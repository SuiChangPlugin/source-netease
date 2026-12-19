// Only the primitives required by the upstream EAPI and the NCM container reader.
const core = require("crypto-js/core")
require("crypto-js/lib-typedarrays")
require("crypto-js/aes")
require("crypto-js/mode-ecb")
require("crypto-js/pad-nopadding")
require("crypto-js/md5")
module.exports = core
