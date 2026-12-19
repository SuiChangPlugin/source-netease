// 仅在打包时由各自插件引入。保留来源行和真实时间戳，不按长度推算缺失的时间。
const stamp = /^(?:\[(?:(?:\d{1,2}:)?\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?|\d+,\d+)\]\s*)+/
const marker = /\(\d+,\d+(?:,-?\d+)?\)|<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g
const credits = /^(?:作词|作曲|作詞|词曲|编曲|編曲|制作人|录音|混音|演唱|歌手|词|曲|歌词提供|歌词制作|歌词编辑|歌词翻译|翻译|作曲者|演奏|lyrics?(?: by)?|singer|artist|compos(?:er|ed by)|arrang(?:er|ed by)|producer|vocals?)\s*[:：]/i
const empty = /^(?:(?:此|本|该|這|該)?(?:歌曲|曲目|音乐|首歌)?(?:为|是|為)?(?:没有填词的)?(?:纯音乐|純音樂)|(?:此歌曲|该歌曲|本歌曲|该曲目)?(?:暂无|暫無|无|無|没有|未收录)(?:滚动|同步|动态)?(?:歌词|歌詞)|歌词尚未收录|instrumental|no lyrics(?: available)?|インストゥルメンタル|歌詞なし)[\s，,。！!.~]*(?:请您?欣赏|請您?欣賞)?[\s，,。！!.~]*$/i
const tag = /^\[(?:(?:ti|ar|al|by|re|ve|length|language|id|kana|tool|encoding|au|la|artist|title|album|author|composer)\s*:[^\]]*|(?:verse|chorus|pre-chorus|bridge|intro|outro|instrumental|music|applause|音乐|音樂|前奏|间奏|尾奏|主歌|副歌)(?:\s+\d+)?)\]$/i

function sheet(raw) {
    const rows = []
    let offset = "", skipped = false, timed = 0, words = 0
    if (typeof raw === "string") for (const line of raw.slice(0, 1000000).split(/\r\n?|\n/, 15000)) {
        const text = line.trim()
        if (!text) continue
        if (/^\[offset\s*:\s*[+-]?\d+\]$/i.test(text)) {
            offset = text
            continue
        }
        // 网易云 YRC 的 JSON 制作人员记录不属于演唱文本。
        if (/^\{\s*"(?:t|c)"\s*:/.test(text)) continue
        const body = text.replace(stamp, "")
        const plain = body.replace(marker, "").trim()
        if (!plain || credits.test(plain) || /^https?:\/\/\S+$/i.test(plain)) continue
        if (empty.test(plain.replace(/^[【\[(（\s]+|[\s】\])）]+$/g, ""))) {
            skipped = true
            continue
        }
        // 忽略只含分隔符、音符的行，单字及重复的副歌仍有意义。
        if (tag.test(plain) || !/[\p{L}\p{N}]/u.test(plain)) continue
        const rank = body === text ? 0 : body === plain ? 1 : 2
        rows.push({line, plain, rank})
        if (rank) timed++
        if (rank > 1) words++
    }
    return {rows, offset, timed, words, skipped}
}

// 只合并完整原文中有唯一对应位置的行。若同一句在副歌重复出现，首尾两次匹配
// 指向不同位置就不挪动时间。原偏移不同也不混合，避免改变整首歌词的含义。
function enrich(full, fragment) {
    if (full.offset !== fragment.offset || !fragment.timed) return
    const first = []
    let left = 0
    for (const row of fragment.rows) {
        while (left < full.rows.length && full.rows[left].plain !== row.plain) left++
        if (left === full.rows.length) return
        first.push(left++)
    }
    let right = full.rows.length - 1
    for (let i = fragment.rows.length - 1; i >= 0; i--) {
        const row = fragment.rows[i]
        while (right >= first[i] && full.rows[right].plain !== row.plain) right--
        if (right === first[i] && row.rank > full.rows[right].rank) full.rows[right] = row
        right--
    }
}

function select(a, b) {
    const more = a.rows.length !== b.rows.length ? a.rows.length > b.rows.length
        : a.timed !== b.timed ? a.timed > b.timed : a.words >= b.words
    const full = more ? a : b
    if (!full.rows.length) return ""
    enrich(full, more ? b : a)
    const lines = full.rows.map(row => row.line)
    if (full.offset) lines.unshift(full.offset)
    return lines.join("\n")
}

/** 合并同曲两种官方歌词来源。状态只供扩展决定是否还需获取备用歌词。 */
export function lyricSources(primary, alternate) {
    const a = sheet(primary?.main)
    const b = sheet(alternate?.main)
    const main = select(a, b)
    const translation = main ? select(sheet(primary?.translation), sheet(alternate?.translation)) : ""
    return {lyrics: {main, translation}, timed: a.timed + b.timed > 0, absent: !main && (a.skipped || b.skipped)}
}
