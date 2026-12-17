@echo off
rem Opens the Auction Tracker in your browser (served from this folder on localhost).
cd /d "%~dp0web"
start "" http://localhost:8642
python -m http.server 8642 --bind 127.0.0.1
