# notiftest

Test tool to send notifications on Firefox

## Quick start
Requirements: Python 3. Node 18+ only for the push tests (the Firefox build's `~/.mozbuild/node` also works).

```
git clone <repo-url>
cd <cloned-folder>
```
Then run the installer for your system (each folder in `install/` has its own `install` and `uninstall`):

| System | Install | Uninstall |
|---|---|---|
| Windows | `install\windows\install.cmd` | `install\windows\uninstall.cmd` |
| macOS / Linux | `sh install/macos-linux/install.sh` | `sh install/macos-linux/uninstall.sh` |

Open a new terminal, then:
```
notiftest start
```
Load `http://localhost:8000/` in the Firefox you want to test and follow [the checklist](sources/docs/CHECKLIST.md).

## Update
```
git pull
```
No reinstall needed: the `notiftest` command points to your clone.

## Docs
- [Usage and commands](sources/docs/README.md)
- [Push tests](sources/docs/PUSH.md)
- [Manual test checklist](sources/docs/CHECKLIST.md)

## License
MPL-2.0
