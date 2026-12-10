@echo off
rem Launcher for notiftest.py: notiftest start | stop | restart | status | list | log
rem The Microsoft Store "python" alias fails the probe, so fall back to the py launcher.
python -c "import http.server" >nul 2>&1
if not errorlevel 1 (
  python "%~dp0notiftest.py" %*
  exit /b
)
py -3 -c "import http.server" >nul 2>&1
if not errorlevel 1 (
  py -3 "%~dp0notiftest.py" %*
  exit /b
)
echo Python 3 not found. Install it from https://www.python.org/ and try again. 1>&2
exit /b 1
