@echo off
REM Abre el juego en tu PC (necesita Python). Deja la ventana abierta mientras juegas.
cd /d "%~dp0"
title Karting Ciudad Empresarial - servidor
python servidor_local.py
if errorlevel 1 pause
