// Claude giả cho kiểm thử: nói đúng giao thức stream-json của Claude Code và ghi nhật ký vào $GIA_HOME. Không gọi mạng.
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eachLine } from '../../server/wire.mjs';

const { GIA_HOME: home, GIA_START: procStart = '' } = process.env;
const args = process.argv.slice(2);
const at = (k) => args[args.indexOf(k) + 1];
const chat = args.includes('--resume') ? at('--resume') : at('--session-id');
let mode = at('--permission-mode');
const dir = join(home, 'projects/-du-an');
mkdirSync(dir, { recursive: true });
mkdirSync(join(home, 'sessions'), { recursive: true });
const put = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const log = (o) => appendFileSync(join(dir, `${chat}.jsonl`), `${JSON.stringify({ cwd: process.cwd(), timestamp: new Date().toISOString(), ...o })}\n`);
const session = (status) => { if (procStart) writeFileSync(join(home, `sessions/${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: chat, cwd: process.cwd(), procStart, status, entrypoint: process.env.GIA_ENTRY ?? 'sdk', statusUpdatedAt: Date.now() })); };
const state = (s) => { session({ idle: 'idle', running: 'busy', requires_action: 'waiting' }[s]); put({ type: 'system', subtype: 'session_state_changed', state: s }); };
let n = 0;
const say = (text) => {
  const id = `m${process.pid}-${++n}`;
  put({ type: 'stream_event', event: { type: 'message_start', message: { id } } });
  put({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'text' } } });
  put({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } });
  const message = { id, model: 'claude-gia', role: 'assistant', content: [{ type: 'text', text }], stop_reason: 'end_turn' };
  put({ type: 'assistant', message });
  log({ type: 'assistant', message });
};
const end = (more = {}) => { put({ type: 'result', subtype: 'success', result: '', ...more }); state('idle'); };
let asking = null;

// Đo từ Claude Code 2.1.358: SIGINT thì thoát êm với mã 0, SIGTERM thì mã 143 và VS Code báo "stopped unexpectedly".
process.on('SIGINT', () => { if (!process.env.GIA_LI) process.exit(0); });
process.on('SIGTERM', () => process.exit(143));
session('idle');
eachLine(process.stdin, (l) => {
  const d = JSON.parse(l);
  if (d.type === 'control_request') {
    const { subtype } = d.request;
    if (subtype === 'get_usage') { // GIA_USAGE: câu trả lời, "cu" là bản Claude Code chưa có yêu cầu này, "im" là không trả lời
      appendFileSync(join(home, 'hoi-muc-dung'), `${JSON.stringify(args)}\n`);
      const said = process.env.GIA_USAGE;
      if (said === 'cu') put({ type: 'control_response', response: { subtype: 'error', request_id: d.request_id, error: 'Unsupported control request subtype: get_usage' } });
      else if (said !== 'im') put({ type: 'control_response', response: { subtype: 'success', request_id: d.request_id, response: JSON.parse(said) } });
      return;
    }
    const response = subtype === 'initialize' ? { models: [{ value: 'opus', displayName: 'Opus', supportedEffortLevels: ['low', 'high'] }], commands: [{ name: 'compact', description: 'Tóm tắt' }] } : {};
    if (subtype === 'set_permission_mode') response.mode = mode = d.request.mode;
    put({ type: 'control_response', response: { subtype: 'success', request_id: d.request_id, response } });
    if (subtype === 'interrupt') { log({ type: 'user', message: { content: '[Request interrupted by user]' } }); end(); }
  } else if (d.type === 'control_response') {
    const { behavior, message, updatedPermissions } = d.response.response;
    if (asking !== d.response.request_id) return;
    asking = null;
    state('running');
    say(behavior === 'allow' ? `Được phép${updatedPermissions ? ' mãi' : ''}, đã làm.` : `Bị từ chối: ${message.split('The user said: ')[1] ?? 'không lời dặn'}`);
    end();
  } else if (d.type === 'user') {
    const text = d.message.content.map((b) => b.text ?? '(hình)').join('');
    put({ type: 'system', subtype: 'init', model: 'claude-gia', permissionMode: mode });
    state('running');
    log({ type: 'user', permissionMode: mode, message: { content: d.message.content } });
    if (text.includes('xin phép')) {
      asking = 'hoi-1';
      const why = text.includes('hook') ? { decision_reason_type: 'hook', decision_reason: ' Detected a destructive delete command:\r\nrm -rf .next\nRun it?\n', suppress_always_allow_rule: true } : {};
      put({ type: 'control_request', request_id: asking, request: { ...why, subtype: 'can_use_tool', tool_name: 'Bash', input: text.includes('hook') ? { command: 'rm -rf .next', description: 'Xóa bản dựng cũ' } : { command: 'ls -la' }, permission_suggestions: [{ type: 'addRules', behavior: 'allow', rules: [{ toolName: 'Bash', ruleContent: 'ls:*' }] }] } });
      state('requires_action');
    } else if (text.includes('chạy lâu')) return;
    else if (text.includes('chết')) process.exit(3);
    else if (text.includes('hết lượt')) { put({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: Math.round(Date.now() / 1000) + 3600 } }); put({ type: 'assistant', error: 'rate_limit', message: { id: 'x', model: '<synthetic>', content: [{ type: 'text', text: 'Hết lượt dùng' }] } }); end({ is_error: true, result: 'Hết lượt dùng' }); }
    else { say(`Đã nhận: ${text}`); end(); }
  }
}).on('end', () => { rmSync(join(home, `sessions/${process.pid}.json`), { force: true }); process.exit(0); });
