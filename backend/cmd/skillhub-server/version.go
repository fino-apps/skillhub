package main

// appVersion 由构建脚本通过 -ldflags -X main.appVersion=... 注入；
// 桌面版同时会优先读取 MyGo 打包时写入的应用版本号。
var appVersion string
