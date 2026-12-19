// The modules are taken from the locked MIT release. Only the public request callback is used.
import requestCrypto from "../../.upstream/netease/util/crypto.js"
import crypto from "../../tools/crypto-parts.cjs"
export { default as player } from "../../.upstream/netease/module/song_url_v1.js"
export { default as bitrate } from "../../.upstream/netease/module/song_url.js"
export { default as download } from "../../.upstream/netease/module/song_download_url_v1.js"
export { default as lyrics } from "../../.upstream/netease/module/lyric_new.js"
export { default as account } from "../../.upstream/netease/module/user_account.js"
export { default as lists } from "../../.upstream/netease/module/user_playlist.js"
export { default as playlist } from "../../.upstream/netease/module/playlist_detail.js"
export { default as detail } from "../../.upstream/netease/module/song_detail.js"
export { default as search } from "../../.upstream/netease/module/cloudsearch.js"

export { lyricSources } from "../lyrics.mjs"
export const eapi = requestCrypto.eapi

/** Open a padded, block-aligned NCM metadata field. The file stream stays in the host. */
export function openBlock(input, key) {
  if (!input.length || input.length % 16 !== 0) throw new Error("封装数据不完整")
  const bytes = crypto.AES.decrypt({ciphertext:crypto.lib.WordArray.create(new Uint8Array(input))},
    crypto.enc.Utf8.parse(key), { mode:crypto.mode.ECB, padding:crypto.pad.NoPadding })
  const result = new Uint8Array(bytes.sigBytes)
  for (let i=0;i<result.length;i++) result[i] = bytes.words[i >>> 2] >>> (24 - (i%4)*8)
  const count = result[result.length-1]
  if (count < 1 || count > 16 || result.subarray(result.length-count).some(v => v !== count))
    throw new Error("无法读取此版本的 NCM，请选择完整的已授权通用音频")
  return result.subarray(0,result.length-count)
}
