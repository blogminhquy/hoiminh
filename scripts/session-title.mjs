// Gợi ý tên phiên chat mang số phiên bản, dạng "v1.64.0 · Tóm tắt việc". Luật ở CLAUDE.md, luật 9 của "Làm song song nhiều phiên".
//   pnpm session:title --bump minor "Tóm tắt việc"     phiên làm việc, lượt đầu: số dự kiến (có "?") từ main + mức tăng
//   pnpm session:title "Tóm tắt việc"                  nhánh đã có phiếu: lấy mức tăng từ phiếu; đã đóng số: lấy số thật
//   pnpm session:title --version 1.64.0 "<tên cũ>"    phiên merge: thay số dự kiến trong tên cũ bằng số thật
//   --no-fetch                                         không gọi `git fetch` (khi không có mạng)
//   --hook                                             dùng cho hook SessionStart: không fetch, chỉ in lời nhắc, không bao giờ báo lỗi
import { BUMPS, parseFragment, parseVersion, sessionTitle, sessionVersion } from './lib/parallel-core.mjs';
import { FILES, packageVersion, read, readAt, readFragments, tryGit } from './lib/repo.mjs';

const args = process.argv.slice(2);
const valueOf = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const flag = (name) => args.includes(name);
const options = new Set(['--bump', '--version']);
const summary = args.filter((arg, i) => !arg.startsWith('--') && !options.has(args[i - 1])).join(' ').trim();
const remoteId = process.env.CLAUDE_CODE_REMOTE_SESSION_ID ?? '';
const ownSession = remoteId ? `session_${remoteId.replace(/^cse_/, '')}` : null;

function stop(message) {
  console.error(message);
  process.exit(1);
}

function mainVersion() {
  const atMain = readAt('origin/main', FILES.packageJson);
  return packageVersion(atMain === '' ? read(FILES.packageJson) : atMain);
}

if (flag('--hook')) {
  try {
    const version = mainVersion();
    console.info(
      [
        `Dự án này đặt tên phiên chat theo số phiên bản (CLAUDE.md, luật 9 của "Làm song song nhiều phiên"). Main đang ở bản ${version}.`,
        'Nếu việc của phiên này sẽ lên bản mới (sửa mã trong apps/ hoặc packages/), thì ngay lượt đầu, khi đã biết là patch hay minor:',
        '`pnpm session:title --bump <patch|minor> "<tóm tắt việc>"`, rồi đặt tên phiên đúng chuỗi in ra bằng set_session_title.',
      ].join('\n'),
    );
  } catch {
    // Lời nhắc chỉ để tiện, đọc repo lỗi thì thôi, không chặn phiên.
  }
  process.exit(0);
}

try {
  const bump = valueOf('--bump');
  if (bump !== null && !BUMPS.includes(bump)) stop(`--bump phải là một trong: ${BUMPS.join(', ')}.`);
  const given = valueOf('--version');
  if (given !== null) parseVersion(given);

  let version;
  if (given !== null) {
    version = { version: given, final: true };
  } else {
    if (!flag('--no-fetch') && tryGit('fetch', '--quiet', 'origin', 'main') === null) {
      console.warn('Không fetch được origin/main, tính theo bản main đang có trên máy.');
    }
    const bumps = readFragments().map((f) => parseFragment(f.name, f.text).bump);
    version = sessionVersion({ mainVersion: mainVersion(), headVersion: packageVersion(read(FILES.packageJson)), bumps, bump });
  }

  if (!version) {
    console.info('Nhánh chưa có phiếu trong changes/ và chưa nêu --bump: việc này chưa lên bản mới, tên phiên chỉ có tóm tắt.');
    console.info('Việc có sửa mã trong apps/ hoặc packages/ thì chạy lại với --bump patch (sửa lỗi) hoặc --bump minor (thêm tính năng).');
  }
  const title = sessionTitle(version, summary || '<tóm tắt việc>');
  console.info(`Tên phiên: ${title}`);
  if (version && !version.final) console.info('Dấu "?" là số dự kiến. Phiên merge đổi thành số thật lúc đóng số.');
  if (given !== null) console.info('Đặt cho phiên đã làm nhánh (stamp-version in ra), không phải phiên merge.');
  else if (ownSession) console.info(`Đặt cho phiên này: set_session_title với session_id ${ownSession}.`);
  else console.info('Phiên chạy trên máy (không có set_session_title): báo chủ dự án tên này để đổi bằng /rename.');
} catch (error) {
  stop(error.message);
}
