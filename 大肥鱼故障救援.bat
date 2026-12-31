@echo off
chcp 65001 >nul
title 大肥鱼桌宠 · 离线故障救援与诊断日志工具
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0app\diag-rescue.ps1"
