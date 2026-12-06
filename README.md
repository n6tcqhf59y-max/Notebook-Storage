# 笔记收纳

Windows 上的桌面笔记，窗口是毛玻璃风格。程序用 Electron 跑。

## 安装

需要本机已有 Node.js。在这个目录打开终端，执行：

```
npm install
```

## 启动

任选一种：

- 双击 `启动文本管理器.vbs`（不弹出命令行窗口）
- 双击 `启动文本管理器.bat`
- 在这个目录执行 `npm start`

## 个人数据

笔记和设置不在这个代码目录里，在本机：

`%APPDATA%\text-manager`

也就是 `C:\Users\<用户名>\AppData\Roaming\text-manager\`。

| 路径 | 内容 |
| --- | --- |
| `notes.json` | 笔记 |
| `settings.json` | 界面设置 |
| `backups\` | 笔记的自动备份 |
| `assoc-previous-defaults.json` | 登记文件关联之前记下的原来的默认打开方式 |
| `error.log` | 运行时错误日志 |
