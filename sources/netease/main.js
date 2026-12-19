/* 随唱 · 网易云音乐文件型扩展。会话由宿主保管，脚本不接触登录 Cookie 明文。 */
const PLATFORM = "网易云音乐";
const SITE = "https://music.163.com/";
const DESKTOP = "https://interfacepc.music.163.com/eapi/";
const BROWSER = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const SHARE = ["music.163.com", "163cn.tv"];
const ART = ["music.126.net"];
const AUDIO = ["music.163.com", "music.126.net"];
const NUMBER = /^[1-9][0-9]{0,14}$/;
const FORM = {"Content-Type": "application/x-www-form-urlencoded; charset=UTF-8"};


function fail(message) {
    throw new Error(message);
}

function login(message) {
    const error = new Error(message || ("请登录" + PLATFORM + "后重试"));
    error.loginRequired = true;
    throw error;
}

function busy() {
    const error = new Error(PLATFORM + "暂时限制访问，请稍后重试");
    error.throttled = true;
    throw error;
}

async function optional(operation) {
    try {
        return await operation();
    } catch (error) {
        if (error.loginRequired || error.throttled) throw error;
        return null;
    }
}

function rows(items) {
    return Array.isArray(items) ? items.filter(x => x && typeof x === "object") : [];
}

function text(value, max = 240) {
    return typeof value === "string" || typeof value === "number"
        ? String(value).replace(/[\x00-\x1f\x7f]/g, "").trim().slice(0, max) : "";
}

function artists(list) {
    return rows(list).map(a => text(a.name || a.title || a[0])).filter(Boolean).join(" / ").slice(0, 180)
        || "未知歌手";
}

function check(value, pattern, message = "歌曲编号不正确") {
    if (typeof value !== "string" || !pattern.test(value)) fail(message);
    return value;
}

function selection(items, title, playlist = false, expected = 0) {
    const unique = new Map();
    for (const row of items) {
        if (row && row.key && !unique.has(row.key)) unique.set(row.key, row);
    }
    if (!unique.size) fail("未读到歌曲，请检查链接、歌单权限或搜索词");
    if (unique.size > 10000) fail("歌单超过 10000 首，请分批导入");
    return {title: text(title) || "单曲", video: false, playlist, selectedKey: "",
        expected: Math.max(Number(expected) || 0, unique.size), items: Array.from(unique.values())};
}

function searchWord(input) {
    const query = text(input.query, 100);
    if (!query) fail("请输入歌名或歌手");
    return query;
}

function form(fields) {
    return Object.keys(fields).map(key => {
        const value = fields[key];
        return encodeURIComponent(key) + "=" + encodeURIComponent(typeof value === "object"
            ? JSON.stringify(value) : String(value));
    }).join("&");
}

// 只接受清单中对应种类的官方地址，宿主还会检查每次跳转和实际下载量。
function address(value, domains) {
    if (typeof value !== "string" || value.length > 8192 || /[\\\x00-\x20\x7f]/.test(value)) return "";
    const url = value.replace(/^\/\//, "https://").replace(/^http:\/\//i, "https://");
    const match = /^https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?::443)?(?=[/?#]|$)/i.exec(url);
    if (!match) return "";
    const host = match[1].toLowerCase();
    return domains.some(root => host === root || host.endsWith("." + root)) ? url : "";
}

function split(url) {
    const parts = /^https:\/\/([^/:?#]+)(?::443)?(.*)$/i.exec(url);
    if (!parts) fail("分享链接格式不正确");
    const query = Object.create(null);
    for (const match of parts[2].matchAll(/[?&#]([A-Za-z0-9_]+)=([^&#]*)/g)) {
        try {
            query[match[1].toLowerCase()] = decodeURIComponent(match[2]);
        } catch (_) { /* 其他追踪参数无需解码 */ }
    }
    const page = parts[2].split("#/").pop().split(/[?#]/)[0].replace(/\/+$/, "");
    return {host: parts[1].toLowerCase(), path: page.startsWith("/") ? page : "/" + page, query};
}

function links(value) {
    const raw = String(value || "").replace(/&amp;/g, "&").replace(/\\\//g, "/").replace(/\\u0026/g, "&");
    return (raw.match(/https?:\/\/[a-z0-9._~:/?#\[\]@!$&'()*+,;=%-]+/ig) || []).slice(0, 60)
        .map(link => address(link.replace(/[.,)\]']+$/, ""), SHARE)).filter(Boolean);
}

async function resolve(input, client) {
    const target = links(String(input.link || "").slice(0, 16000))[0];
    if (!target) fail("请粘贴" + PLATFORM + "的单曲或歌单分享链接");
    const direct = identify(split(target));
    if (direct) return direct;
    const endpoint = shortUrl(split(target));
    if (!endpoint) fail("无法读取这个分享地址，请复制网页版单曲或歌单链接");
    const first = await client.request(endpoint, {auth: false, redirectOnly: true});
    const finalURL = address(first.url, SHARE);
    const found = finalURL && identify(split(finalURL));
    if (found) return found;
    const body = first.text || (await client.request(endpoint, {auth: false})).text;
    for (const value of links(String(body || "").slice(0, 2 << 20))) {
        const result = identify(split(value));
        if (result) return result;
    }
    fail("短链未返回歌曲信息，请复制网页版地址");
}

function clientFor(sdk, input, action) {
    const account = sdk.account || {};
    const signed = !input.guest && account.loggedIn === true;
    const client = {
        sdk, account, signed, remaining: 24,
        async request(url, options = {}) {
            if (client.remaining <= 0) fail("本次歌单请求过多，请分批导入");
            client.remaining--;
            const auth = options.auth === undefined ? signed : !!options.auth;
            const headers = Object.assign({"Referer": SITE, "Accept": "*/*",
                "User-Agent": BROWSER
            }, options.headers || {});
            const response = await sdk.request({
                url, method: options.method || "GET", headers, body: options.body || "",
                auth, redirectOnly: !!options.redirectOnly
            });
            if (response.status === 429) busy();
            if (response.status === 401 && auth) login("登录已失效，请重新登录" + PLATFORM);
            if (action === "audio" && !signed && response.status === 401) login();
            if (action === "audio" && response.status === 403) {
                if (!signed) login("网易云未签发播放地址（HTTP 403），请登录后按账号权限重试");
                if (input.original) fail("网易云拒绝原曲下载（HTTP 403），未再次申请，请检查下载权限或补充本地音频");
                const error = new Error("网易云未签发播放地址（HTTP 403），可按账号权限下载原曲或补充本地音频");
                error.refused = true;
                throw error;
            }
            if (response.status < 200 || response.status >= (options.redirectOnly ? 400 : 300)) {
                const error = new Error(PLATFORM + "请求失败（HTTP " + response.status + "）");
                error.transient = response.status === 408 || response.status >= 500;
                throw error;
            }
            return response;
        },
        async json(url, options) {
            const response = await client.request(url, options);
            const raw = response.text || "";
            // 仅解析 JSON 或 JSONP 中的 JSON 数据，绝不执行响应中的脚本。
            const begin = raw.indexOf("{");
            const end = raw.lastIndexOf("}");
            if (begin >= 0 && end > begin) {
                try { return JSON.parse(raw.slice(begin, end + 1)); } catch (_) {}
            }
            fail(PLATFORM + "暂未返回有效数据，请稍后重试");
        }
    };
    return client;
}

function artwork(input) {
    const url = address(input.cover, ART);
    if (!url) fail("没有可用的官方封面");
    return {url, headers: {"Referer": SITE}, format: "jpg"};
}

function media(url, format, alternatives = []) {
    const source = address(url, AUDIO);
    if (!source) fail(PLATFORM + "没有提供可用的官方音频地址");
    const ext = String(format || source.split(/[?#]/)[0].split(".").pop()).toLowerCase();
    return {url: source, format: /^(mp3|flac|m4a|aac|ogg|wav)$/.test(ext) ? ext : "mp3",
        headers: {"Referer": SITE, "User-Agent": BROWSER, "Accept": "*/*"}, chunkBytes: 10 * 1024 * 1024,
        urls: alternatives.filter(s => s !== source && address(s, AUDIO)),
        decode: "auto"};
}

function utf8(bytes) {
    const words = [];
    let block = "";
    for (let i = 0; i < bytes.length;) {
        let cp = bytes[i++];
        if (cp >= 128) {
            const count = cp < 0xe0 ? 1 : cp < 0xf0 ? 2 : 3;
            if (cp < 0xc2 || cp > 0xf4 || i + count > bytes.length) fail("文本编码不正确");
            cp &= (1 << (6 - count)) - 1;
            for (let j = 0; j < count; j++) {
                const next = bytes[i++];
                if ((next & 0xc0) !== 0x80) fail("文本编码不正确");
                cp = (cp << 6) | (next & 63);
            }
            if (cp > 0x10ffff || (cp >= 0xd800 && cp < 0xe000)) fail("文本编码不正确");
        }
        block += String.fromCodePoint(cp);
        if (block.length >= 2048) {
            words.push(block);
            block = "";
        }
    }
    return words.join("") + block;
}

// 仅对当前输入文件做有界读取，不允许脚本枚举文件或自行写入任意路径。
function readBlock(sdk, size, start, count) {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(count) ||
        start < 0 || count < 0 || start + count > size) fail("文件不完整，请重新获取音频");
    if (!count) return new Uint8Array(0);
    const data = sdk.read(start, count);
    if (!data || data.length !== count) fail("音频数据不完整，请重新下载");
    return data;
}

function starts(data, value, position = 0) {
    for (let i = 0; i < value.length; i++)
        if (data[i + position] !== value.charCodeAt(i)) return false;
    return true;
}

function le32(data, offset) {
    return (data[offset] | data[offset + 1] << 8 | data[offset + 2] << 16 | data[offset + 3] << 24) >>> 0;
}

function audioFormat(head) {
    if (starts(head, "fLaC")) return "flac";
    if (starts(head, "OggS") && head[4] === 0) return "ogg";
    if (starts(head, "ftyp", 4)) return "m4a";
    if (starts(head, "RIFF") && starts(head, "WAVE", 8)) return "wav";
    if (starts(head, "ID3") && head[3] >= 2 && head[3] <= 4 &&
        ((head[6] | head[7] | head[8] | head[9]) & 128) === 0) return "mp3";
    if (head[0] === 255 && (head[1] & 0xf6) === 0xf0) return "aac";
    if (head[0] === 255 && (head[1] & 0xe6) === 0xe2) return "mp3";
    return "";
}


function identify({host, path, query}) {
    if (host !== "music.163.com" && !host.endsWith(".music.163.com")) return null;
    const match = /\/(song|songlist|playlist)(?:\.html)?(?:\/([0-9]+))?$/i.exec(path);
    const id = query.id || match?.[2];
    return match && NUMBER.test(id || "") ? {id, playlist: match[1].toLowerCase() !== "song"} : null;
}

function shortUrl({host, path}) {
    return host === "163cn.tv" && /^\/[A-Za-z0-9_-]{1,100}$/.test(path) ? "https://" + host + path : "";
}

function cloudItem(row) {
    const key = text(row?.id);
    const title = text(row?.name);
    if (!NUMBER.test(key) || !title) return null;
    const album = row.al || row.album || {};
    return {key, title, artist: artists(row.ar || row.artists),
        cover: address(album.picUrl, ART), duration: Math.max(0, Number(row.dt || row.duration) || 0),
        number: key, mediaMid: "", group: "", backing: false};
}

function status(data, signed) {
    const code = Number(data?.code);
    if (code === 429) busy();
    if ([301, 302, 401].includes(code)) {
        if (signed) login("网易云登录已失效，请重新登录");
        login();
    }
    return data;
}

async function web(client, path, fields, auth = client.signed) {
    const result = await client.json(SITE + "api/" + path, {method: "POST", headers: FORM,
        auth, body: form(fields)});
    return status(result, auth);
}

// 仅封装当前业务参数。认证字段由宿主按域注入，插件始终拿不到登录 Cookie。
async function desktop(client, path, fields, auth = client.signed) {
    const route = "/api/" + path;
    const timestamp = Date.now();
    const header = {os: "pc", appver: "3.1.17.204416", versioncode: "140",
        channel: "netease", buildver: String(Math.floor(timestamp / 1000)),
        requestId: timestamp + "_" + Math.floor(1000 + Math.random() * 9000)};
    const body = form(NetEaseVendor.eapi(route, {...fields, header, e_r: false}));
    return status(await client.json(DESKTOP + path,
        {method: "POST", headers: FORM, body, auth}), auth);
}

// npm 模块负责路径、字段和接口版本。宿主独占网络与会话，模块仅收到本次业务参数。
async function endpoint(client, method, query, transport = desktop, auth = client.signed) {
    let raw, issue;
    try {
        await method(query, async (path, fields) => {
            if (!path.startsWith("/api/")) fail("不支持的网易云接口，请更新插件");
            // 只在选择常规 MP3 时覆盖上游的默认 FLAC 编码，避免音质和容器不一致。
            if (method === NetEaseVendor.player && LEVELS.some(item => item.name === query.level))
                fields.encodeType = "mp3";
            try {
                raw = await transport(client, path.slice(5), fields, auth);
                return {body: raw, cookie: [], status: 200};
            } catch (error) {
                issue = error;
                throw error;
            }
        });
    } catch (e) {
        // 保留旧版接口的实际状态码，上游的 Node 包装器只在成功时有排序数据。
        if (issue || !raw) throw issue || e;
    }
    if (issue) throw issue;
    if (!raw) fail("网易云没有返回接口数据，请更新插件");
    return raw;
}

async function details(client, ids) {
    const request = {c: JSON.stringify(ids.map(key => ({id: Number(key), v: 0})))};
    let data = null;
    if (client.signed) data = await optional(() => endpoint(client, NetEaseVendor.detail, {ids: ids.join(",")}));
    if (!data?.songs?.length && client.remaining) data = await optional(() => client.json(
        "https://interface3.music.163.com/api/v3/song/detail", {method: "POST", headers: FORM, body: form(request)}));
    if (!data?.songs?.length && client.remaining) data = await optional(() => client.json(
        SITE + "api/v3/song/detail?" + form(request), {auth: false}));
    if (!data?.songs?.length && client.remaining) data = await client.json(
        SITE + "api/song/detail/?" + form({id: ids[0], ids: "[" + ids.join(",") + "]"}), {auth: false});
    const found = new Map();
    const expected = new Set(ids);
    for (const song of rows(data?.songs).map(cloudItem)) if (song && expected.has(song.key)) found.set(song.key, song);
    return ids.map(id => found.get(id)).filter(Boolean);
}

async function playlist(client, id) {
    const params = {id, n: 1000, s: 0};
    let album = null;
    if (client.signed) {
        const result = await optional(() => endpoint(client, NetEaseVendor.playlist, {id}));
        album = result?.playlist;
    }
    for (const path of ["v6/playlist/detail", "v3/playlist/detail", "playlist/detail"]) {
        if (album && (album.tracks?.length || album.trackIds?.length)) break;
        const data = await optional(() => client.json(SITE + "api/" + path + "?" + form(params)));
        if (data) status(data, client.signed);
        album = data?.playlist || data?.result;
    }
    if (!album) fail("读取网易云歌单失败，请检查链接与分享权限");
    const found = new Map();
    for (const item of rows(album.tracks).map(cloudItem)) if (item) found.set(item.key, item);
    const order = new Set();
    for (const row of rows(album.trackIds)) if (NUMBER.test(String(row.id))) order.add(String(row.id));
    const ids = order.size ? Array.from(order) : Array.from(found.keys());
    if (ids.length > 10000) fail("歌单过大，请分成多个歌单后再导入");
    const missing = ids.filter(key => !found.has(key));
    const batch = Math.max(100, Math.min(500, Math.ceil(missing.length / Math.max(1, client.remaining - 1))));
    for (let pos = 0; pos < missing.length && client.remaining > 0; pos += batch) {
        const more = await optional(() => details(client, missing.slice(pos, pos + batch)));
        if (!more?.length) break;
        for (const item of more) found.set(item.key, item);
    }
    return selection(ids.map(key => found.get(key)), album.name || "网易云歌单", true,
        Math.max(ids.length, Number(album.trackCount) || 0));
}

async function search(client, input) {
    const query = searchWord(input);
    const fields = {s: query, type: 1, offset: 0, limit: 40, total: true};
    let data = await optional(() => web(client, "search/get/web", fields, false));
    if (!data?.result?.songs?.length) data = await endpoint(client, NetEaseVendor.search, {keywords: query, limit: 40}, desktop, false);
    const tracks = rows(data?.result?.songs).map(cloudItem).filter(Boolean);
    if (tracks.some(s => !s.cover)) {
        const extra = await optional(() => details(client, tracks.map(s => s.key)));
        const index = new Map((extra || []).map(row => [row.key, row]));
        return selection(tracks.map(item => index.get(item.key) || item), "搜索 · " + query);
    }
    return selection(tracks, "搜索 · " + query);
}

async function lists(client) {
    if (!client.signed) login();
    let account = await optional(() => endpoint(client, NetEaseVendor.account, {}, web));
    if (!account?.profile) account = await desktop(client, "w/nuser/account/get", {});
    const uid = text(account?.profile?.userId);
    if (!NUMBER.test(uid)) login("未能核对网易云账号，请重新登录");
    const items = new Map();
    for (let offset = 0; offset < 10000 && client.remaining; ) {
        const data = await endpoint(client, NetEaseVendor.lists, {uid, limit: 500, offset}, web);
        const entries = rows(data.playlist);
        if (!Array.isArray(data.playlist)) fail("未能读取网易云歌单，请检查登录状态");
        const before = items.size;
        for (const list of entries) {
            const key = text(list.id);
            if (!NUMBER.test(key)) continue;
            items.set(key, {key, title: text(list.name) || "未命名歌单",
                artist: text(list.userId) === uid ? "我创建的" : "我收藏的",
                link: SITE + "playlist?id=" + key});
        }
        if (!data.more || before === items.size) break;
        offset += entries.length;
    }
    return {title: "我的网易云歌单", items: Array.from(items.values())};
}

async function lyrics(client, input) {
    const id = check(input.key, NUMBER);
    const fields = {id, lv: -1, kv: -1, tv: -1, yv: -1, ytv: -1, rv: -1, yrv: -1};
    const requests = [
        () => endpoint(client, NetEaseVendor.lyrics, {id}),
        () => client.json(SITE + "api/song/lyric/v1?" + form(fields)),
        () => client.json(SITE + "api/song/lyric?" + form(fields))
    ];
    for (const [index, request] of requests.entries()) {
        const row = index === requests.length - 1 ? await request() : await optional(request);
        if (!row) continue;
        status(row, client.signed);
        const result = NetEaseVendor.lyricSources(
            {main: row.yrc?.lyric, translation: row.ytlrc?.lyric},
            {main: row.lrc?.lyric, translation: row.tlyric?.lyric});
        // 单行或部分有轴的原文也有校准价值。仅在没有内容时再查其他歌词接口。
        if (result.lyrics.main || result.absent || row.nolyric || row.uncollected || Number(row.code) === 403)
            return result.lyrics;
    }
    return {main: "", translation: ""};
}

// 播放和用户确认的原曲下载共用同一组常规音质，实际编码和码率由宿主读取文件。
const LEVELS = [
    {name: "exhigh", br: 320000},
    {name: "higher", br: 192000},
    {name: "standard", br: 128000}
];

function mediaReply(row, id) {
    const items = Array.isArray(row?.data) ? rows(row.data) : rows([row?.data]);
    const data = items.find(item => String(item.id) === id) || items[0];
    if (data?.id != null && String(data.id) !== id) fail("平台返回的音频与所选歌曲不符");
    const top = Number(row?.code ?? 200);
    const code = top === 200 ? Number(data?.code ?? row?.code) : top;
    const hint = [data?.message, data?.msg, row?.message, row?.msg].map(value => text(value)).join(" ").trim();
    return {data, code, hint, hasLink: !!row?.url || items.some(item => !!item.url)};
}

// 只有明确缺档且未交付任何地址才能再次申请原曲，模糊拒绝或空响应均不推断为缺档。
function missingLevel(hint) {
    if (/权限|会员|购买|付费|版权|额度|限制|下架|无权|登录|试听|vip|quota|payment|denied|forbidden/i.test(hint)) return false;
    return /(?:音质|音質|码率|档位).{0,10}(?:不存在|不可用|不支持|未提供|无资源|暂缺)|(?:没有|未提供|不支持|暂无|缺少|无此|无该).{0,8}(?:档位|音质|音質|码率)|(?:quality|bitrate).{0,16}(?:unavailable|not (?:available|supported|found))|unsupported (?:quality|bitrate)/i.test(hint);
}

function songMedia(reply, client, id, original, hasLower) {
    const {data, code, hint, hasLink} = reply;
    if (code === 429 || /请求过于频繁|访问频繁|too many requests/i.test(hint)) busy();
    if (code >= 500 && code <= 599) fail("网易云音频服务暂时不可用，请稍后重试");
    if ([301, 302, 401].includes(code) || /未登录|需要登录|请先登录|登录失效|登录过期|login required/i.test(hint))
        login(client.signed ? "网易云登录已失效，请重新登录" : "请登录网易云音乐后重试");
    const trial = data?.freeTrialInfo != null || /仅(?:能|可|提供)?试听|试听片段|preview only/i.test(hint) ||
        [data?.trial, data?.isTrial, data?.preview].some(flag => !!flag && flag !== "0" && flag !== "false");
    // 平台可能直接签发低一档的完整音轨。保留这次授权，不按请求值猜测实际命中档。
    if (code === 200 && data?.url && !trial) {
        if (String(data.id) !== id) fail("网易云未能确认音频对应的歌曲编号");
        const plan = media(data.url, data.type || data.encodeType);
        const level = LEVELS.find(item => item.br === Number(data.br)) ||
            LEVELS.find(item => item.name === data.level);
        if (level) plan.variant = level.name;
        return plan;
    }
    if (hasLower && !hasLink && !trial && !(Number(data?.fee) > 0) && [200, 400, 404].includes(code)) {
        // 普通播放地址允许同曲正常返回 url:null 时继续。原曲下载必须有明确的缺档说明。
        if (missingLevel(hint) || (!original && code === 200 && !hint &&
            String(data?.id) === id && (data.url === null || data.url === ""))) return null;
    }
    if (!hasLink && !trial && [200, 400, 404].includes(code) && missingLevel(hint))
        fail("网易云没有提供可用的音质档位，请补充本地音频");
    if (code === 400) fail("网易云没有接受这首歌的请求，请重新获取分享链接");
    if (code === 404 && !(Number(data?.fee) > 0)) fail("音轨不存在或已下架，请核对歌曲版本");
    if (!Number.isFinite(code) || (code === 200 && !data))
        fail("网易云没有返回有效的音频信息，请稍后重试");
    if (!client.signed) {
        if (trial || Number(data?.fee) > 0 || code === 403)
            login("网易云未授权完整播放，可登录后按账号权限重试");
        if (code === 200 && data?.id && !data.url)
            login("网易云未提供完整播放地址，请登录后按账号权限重试");
        fail("网易云暂未提供可用的完整音轨，请核对分享链接或稍后再试");
    }
    if (![200, 403, 404].includes(code)) fail("网易云音频请求失败（" + code + "），请稍后重试");
    return {refused: true, message: original
        ? "当前网易云账号没有获得完整原曲，请确认下载权限或补充本地音频"
        : "网易云仅返回试听或未开放此音轨，可选择下载原曲或补充本地音频"};
}

// 仅临时服务错误允许切换同一档的播放接口，网络异常本身不会触发降档或下载。
async function playback(client, id, level, refresh) {
    const byLevel = () => endpoint(client, NetEaseVendor.player, {id, level: level.name});
    const byRate = () => endpoint(client, NetEaseVendor.bitrate, {id, br: level.br});
    const plans = refresh ? [byRate, byLevel] : [byLevel, byLevel, byRate];
    for (const request of plans) {
        let result;
        try {
            result = await request();
        } catch (error) {
            if (error.loginRequired || error.throttled ||
                (!error.transient && !/无法连接到媒体服务|暂未返回有效数据/.test(error.message))) throw error;
            continue;
        }
        const reply = mediaReply(result, id);
        if (!reply.hasLink && (reply.code === 408 || (reply.code >= 500 && reply.code <= 599))) continue;
        return reply;
    }
    return mediaReply(await endpoint(client, NetEaseVendor.bitrate, {id, br: level.br}, web), id);
}

async function audio(client, input) {
    const id = check(input.key, NUMBER);
    const original = input.original === true;
    const refresh = input.refresh === true;
    if (original && !client.signed) login();
    if (original && refresh) fail("原曲下载可能占用额度，请确认后重新申请");
    const previous = refresh && [403, 567].includes(input.previousStatus)
        ? LEVELS.findIndex(item => item.name === input.previousVariant) : -1;
    // 已知是哪一档 CDN 拒绝时，直接从下一档申请。最低档只能尝试重新签发。
    for (let i = Math.min(previous + 1, LEVELS.length - 1); i < LEVELS.length; i++) {
        const level = LEVELS[i];
        const reply = original
            ? mediaReply(await endpoint(client, NetEaseVendor.download, {id: Number(id), level: level.name}), id)
            : await playback(client, id, level, refresh);
        const plan = songMedia(reply, client, id, original, i + 1 < LEVELS.length);
        if (plan) return plan;
    }
}

/** 输入由宿主按操作提供。登录成功后，由宿主重新提交同一首歌的请求。 */
async function run(action, input, sdk) {
    if (input.guest && action === "lists") fail("请在主机上管理账号");
    const client = clientFor(sdk, input, action);
    try {
        switch (action) {
            case "parse": {
                const link = await resolve(input, client);
                return link.playlist ? await playlist(client, link.id) : selection(await details(client, [link.id]));
            }
            case "search": return await search(client, input);
            case "lists": return await lists(client);
            case "lyrics": return await lyrics(client, input);
            case "audio": return await audio(client, input);
            case "art": return artwork(input);
            default: fail("网易云音乐插件没有这个操作");
        }
    } catch (error) {
        if (error.loginRequired) return {login: true, message: error.message};
        if (error.refused) return {refused: true, message: error.message};
        throw error;
    }
}


// 标准 NCM 文件中的固定常量属于文件格式，与登录态无关。只读取用户给出的当前文件。
function unmask(data, value) {
    const result = data.slice();
    for (let i = 0; i < result.length; i++) result[i] ^= value;
    return result;
}

function ncmMask(sealed) {
    const prefix = "neteasecloudmusic";
    const key = NetEaseVendor.openBlock(unmask(sealed, 0x64), "hzHRAmso5kInbaxW");
    if (!starts(key, prefix) || key.length <= prefix.length) fail("NCM 音频头损坏或版本不支持");
    const box = new Uint8Array(256), mask = new Uint8Array(256);
    for (let i = 0; i < 256; i++) box[i] = i;
    let cursor = 0;
    for (let i = 0; i < 256; i++) {
        cursor = (cursor + box[i] + key[prefix.length + i % (key.length - prefix.length)]) & 255;
        const temp = box[i];
        box[i] = box[cursor];
        box[cursor] = temp;
    }
    for (let i = 0; i < 256; i++) {
        const j = (i + 1) & 255, a = box[j];
        mask[i] = box[(a + box[(j + a) & 255]) & 255];
    }
    key.fill(0);
    box.fill(0);
    return mask;
}

function ncmMetadata(block, sdk) {
    if (!block.length) return {};
    try {
        const value = utf8(unmask(block, 0x63)).replace(/^163 key\(Don't modify\):/, "").trim();
        const plain = utf8(NetEaseVendor.openBlock(sdk.bytes(value), "#14ljk_!\\]&0U<'("));
        const meta = JSON.parse(plain.slice(plain.indexOf("{")));
        return meta.mainMusic || meta;
    } catch (_) {
        // 旧版可没有完整标签。音频是否可用仍由头部与实际音轨决定。
        return {};
    }
}

/** 普通音轨直接保留。标准 NCM 在宿主限额内跳过封面区，逐块处理音频载荷。 */
function decoder(tag, size, sdk) {
    if (!Number.isSafeInteger(size) || size < 32 || size > (512 << 20)) fail("音频大小超出支持范围");
    const first = readBlock(sdk, size, 0, 32);
    if (!starts(first, "CTENFDAM")) {
        if (audioFormat(first)) return null;
        fail("网易云未提供完整的通用音轨或标准 NCM，请重新获取或选择本地音频");
    }
    let cursor = 10;
    function block(count) {
        const data = readBlock(sdk, size, cursor, count);
        cursor += count;
        return data;
    }
    function length(max) {
        const value = le32(block(4), 0);
        if (value > max) fail("NCM 数据段长度无效");
        return value;
    }
    const mask = ncmMask(block(length(4096)));
    const meta = ncmMetadata(block(length(2 << 20)), sdk);
    block(5); // CRC 与保留位。
    const allocated = length(32 << 20);
    const actual = length(32 << 20);
    const start = cursor + Math.max(allocated, actual);
    if (size - start < 128) fail("NCM 没有完整的音频载荷");
    function transform(chunk, offset) {
        for (let i = 0; i < chunk.length; i++) chunk[i] ^= mask[(offset + i) & 255];
        if (!offset && chunk.length >= 16 && !audioFormat(chunk)) fail("NCM 内部音频格式不可用");
        return chunk;
    }
    let format = "";
    if (start + 32 <= (16 << 20) || size - start <= (16 << 20)) {
        const header = transform(readBlock(sdk, size, start, 32).slice(), 0);
        format = audioFormat(header);
        if (starts(header, "ID3")) {
            let offset = 0;
            for (let i = 6; i < 10; i++) offset = (offset << 7) | (header[i] & 127);
            offset += 10;
            if (start + offset + 8 <= Math.min(size, 16 << 20)) {
                const payload = transform(readBlock(sdk, size, start + offset, 8).slice(), offset);
                if (starts(payload, "fLaC")) format = "flac";
            }
        }
    } else {
        // 超大的预留图片区可能令首个音频字节超出读取窗口。首块实际载荷仍会校验。
        format = text(meta.format, 8).toLowerCase();
    }
    if (!/^(flac|mp3|m4a|ogg|wav|aac)$/.test(format)) fail("未识别出 NCM 内的音频格式");
    const cloudId = text(meta.musicId);
    return {start, end: size, format, transform, title: text(meta.musicName),
        artist: meta.artist ? artists(meta.artist) : "", cloudId: NUMBER.test(cloudId) ? cloudId : ""};
}
