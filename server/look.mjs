// Chạy lệnh tra cứu trong hộp cát của macOS: chỉ những chương trình đọc thông tin ở dưới được chạy,
// không ghi file, không ra mạng, không gửi tín hiệu, và không đọc được nội dung các nơi hay chứa bí mật.
// Nhờ vậy lệnh do Claude soạn để trả lời câu hỏi không đổi được gì trên máy. Windows không có hộp cát này: ở đó chỉ có lời dặn Claude là chỉ xem.
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { UBUNTU, WINDOWS, stopTree, ubuntuShell, windowsShell } from './system.mjs';

const PROGRAMS = ['/bin/zsh', '/bin/ls', '/bin/cat', '/bin/date', '/bin/df', '/bin/echo',
  ...['head', 'tail', 'grep', 'egrep', 'fgrep', 'find', 'wc', 'sort', 'uniq', 'cut', 'tr', 'awk', 'sed', 'du', 'stat', 'file', 'mdfind', 'mdls', 'uptime',
    'sw_vers', 'uname', 'vm_stat', 'pgrep', 'who', 'w', 'last', 'id', 'basename', 'dirname', 'xargs', 'textutil', 'unzip', 'zipinfo', 'jq', 'plutil', 'git', 'column']
    .map((n) => `/usr/bin/${n}`),
  '/usr/sbin/sysctl', '/usr/sbin/system_profiler', '/usr/sbin/ioreg', '/usr/sbin/lsof', '/usr/sbin/netstat', '/sbin/ifconfig', '/usr/sbin/ipconfig',
  '/Library/Developer/CommandLineTools/usr/bin/git', '/usr/libexec/system_profiler'];

export const LOOK_PROGRAMS = [...new Set([...PROGRAMS, '/usr/bin/top'].map((p) => p.split('/').at(-1)))].join(', ');

const quote = (s) => JSON.stringify(s);
const rx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function profile(home = homedir()) {
  return `(version 1)
(allow default)
(deny file-write*)
(allow file-write-data (literal "/dev/null") (literal "/dev/dtracehelper") (regex #"^/dev/fd/"))
(deny network*)
(deny signal (target others))
(deny appleevent-send)
(deny user-preference-write)
(deny process-exec*)
(allow process-exec* ${PROGRAMS.map((p) => `(literal ${quote(p)})`).join(' ')})
(allow process-exec* (literal "/usr/bin/top") (with no-sandbox))
(deny file-read-data (require-all (vnode-type REGULAR-FILE) (require-any
  (subpath ${quote(`${home}/Library`)})
  (subpath "/Library/Keychains")
  (subpath "/private/var/db")
  (regex #"^${rx(home)}/\\.")
  (regex #"/\\.env[^/]*$")
  (regex #"/\\.(netrc|npmrc|pypirc|git-credentials)$")
  (regex #"/id_(rsa|dsa|ecdsa|ed25519)[^/]*$")
  (regex #"\\.(pem|key|p12|pfx|p8|keychain|keychain-db|kdbx|mobileprovision)$"))))`;
}

/** Hộp cho lệnh Claude tự chạy khi làm việc: tạo mới thì được, xóa, đổi tên hay đọc chỗ chứa bí mật thì không. */
export function workProfile(home = homedir()) {
  const lib = `${home}/Library`;
  return `(version 1)
(allow default)
(deny file-write-unlink (require-not (require-any (subpath "/private/tmp") (subpath "/private/var/folders") (subpath ${quote(`${lib}/Caches`)}) (subpath ${quote(`${lib}/Logs`)}) (regex #"/\\.git/"))))
(deny file-write*
  (subpath ${quote(`${lib}/LaunchAgents`)}) (subpath ${quote(`${lib}/Application Support/DieuKhienMac`)}) (subpath ${quote(`${home}/Applications/Điều Khiển Mac.app`)})
  (subpath ${quote(`${home}/.ssh`)}) (subpath ${quote(`${home}/.claude`)}) (regex #"^${rx(home)}/\\.(zsh|bash|profile|gitconfig|claude)[^/]*$"))
(deny file-read-data (require-all (vnode-type REGULAR-FILE) (require-any
  (subpath ${quote(`${lib}/Keychains`)}) (subpath ${quote(`${lib}/Cookies`)}) (subpath ${quote(`${lib}/Safari`)}) (subpath ${quote(`${lib}/Messages`)}) (subpath ${quote(`${lib}/Mail`)})
  (subpath ${quote(`${lib}/Application Support/Google`)}) (subpath ${quote(`${lib}/Application Support/Firefox`)}) (subpath ${quote(`${lib}/Application Support/DieuKhienMac`)})
  (subpath "/Library/Keychains") (subpath ${quote(`${home}/.ssh`)}) (subpath ${quote(`${home}/.aws`)}) (subpath ${quote(`${home}/.config/gh`)})
  (regex #"^${rx(home)}/\\.(claude\\.json|claude/\\.credentials|[a-z]+_history)[^/]*$")
  (regex #"/\\.env[^/]*$")
  (regex #"/\\.(netrc|npmrc|pypirc|git-credentials)$")
  (regex #"/id_(rsa|dsa|ecdsa|ed25519)[^/]*$")
  (regex #"\\.(pem|key|p12|pfx|p8|keychain|keychain-db|kdbx|mobileprovision)$"))))`;
}

export function look(command, { timeout = 40_000, home = homedir(), limit = 12_000, signal } = {}) {
  return new Promise((resolve) => {
    const child = spawn(...(WINDOWS ? windowsShell(command) : UBUNTU ? ubuntuShell(command, 'look') : ['/usr/bin/sandbox-exec', ['-p', profile(home), '/bin/zsh', '-fc', command]]), {
      cwd: home, detached: !WINDOWS, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: WINDOWS ? process.env : { HOME: home, USER: process.env.USER ?? '', PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'vi_VN.UTF-8', GIT_CONFIG_GLOBAL: '/dev/null', GIT_OPTIONAL_LOCKS: '0', PAGER: 'cat' },
    });
    let out = '';
    let more = false;
    const add = (c) => { if (out.length + c.length > limit) more = true; out = (out + c).slice(0, limit); };
    child.stdout.setEncoding('utf8').on('data', add);
    child.stderr.setEncoding('utf8').on('data', add);
    const kill = () => stopTree(child);
    const timer = setTimeout(() => { add('\n[quá giờ, đã dừng]'); kill(); }, timeout);
    signal?.addEventListener('abort', kill, { once: true });
    const finish = () => { clearTimeout(timer); signal?.removeEventListener('abort', kill); resolve(`${out.trim() || '[không có kết quả]'}${more ? '\n[đã cắt bớt]' : ''}`); };
    child.on('error', (err) => { add(err.message); finish(); });
    child.on('exit', () => setTimeout(finish, 50));
  });
}
