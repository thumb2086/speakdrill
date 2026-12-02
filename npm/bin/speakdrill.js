#!/usr/bin/env node
/**
 * speakdrill 終端機入口：呼叫原生 speakdrill.exe
 *
 * 原生檔由 scripts/install.js 從 GitHub Releases 下載並驗證。
 * 啟動時若遇到 Windows 封鎖（Mark-of-the-Web / 檔案損壞），會自動嘗試修復後重試，
 * 使用者不必手動 Unblock-File。
 */
const { spawn, execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const exe = process.platform === 'win32' ? 'speakdrill.exe' : 'speakdrill';
const dir = process.platform === 'win32' ? 'win32-x64' : 'linux-x64';
const candidates = [
  path.join(__dirname, 'binaries', dir, exe),
  path.join(__dirname, '..', '..', 'target', 'release', exe),
  path.join(__dirname, '..', '..', 'target', 'debug', exe),
];

const bin = candidates.find((p) => fs.existsSync(p));

if (!bin) {
  console.error(
    `[speakdrill] 找不到原生執行檔（${dir}）。\n` +
      `      重新安裝：npm i -g speakdrill@latest\n` +
      `      或從 https://github.com/thumb2086/speakdrill/releases 下載`
  );
  process.exit(1);
}

// 移除 Mark-of-the-Web（從網路下載的 .exe 會被 Windows 擋 → spawn UNKNOWN -4094）
function tryUnblock(target) {
  if (process.platform !== 'win32') return false;
  try {
    execFileSync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
        `Get-ChildItem -LiteralPath '${target.replace(/'/g, "''")}' -Filter *.exe | Unblock-File -ErrorAction SilentlyContinue`],
      { stdio: 'ignore' }
    );
    return true;
  } catch {
    return false;
  }
}

// 檔案是否完整（0 byte 或過小代表下載損壞，spawn 也會 UNKNOWN）
function fileLooksValid(p) {
  try {
    return fs.statSync(p).size >= 512 * 1024;
  } catch {
    return false;
  }
}

function launch() {
  // spawn 對被封鎖 / 損壞的檔案會同步 throw（errno -4094），包在 try 裡才接得住
  try {
    return spawn(bin, process.argv.slice(2), { stdio: 'inherit' });
  } catch (err) {
    return err;
  }
}

let child = launch();

// 啟動失敗：先自我修復（Unblock + 檔案檢查），再重試一次
if (child instanceof Error) {
  const blocked = child.errno === -4094 || String(child).includes('UNKNOWN');
  const valid = fileLooksValid(bin);

  if (!valid) {
    console.error(`[speakdrill] 原生執行檔損壞或下載不完整：${bin}`);
    console.error('  重新安裝可修復：npm i -g speakdrill@latest --force');
    process.exit(1);
  }

  if (blocked) {
    tryUnblock(bin);
    child = launch();
  }

  // 重試後仍是錯誤 → 給出可操作的指引，不要丟原始堆疊
  if (child instanceof Error) {
    console.error(`[speakdrill] 無法啟動 ${bin}`);
    console.error(`  錯誤：${child.message}（errno ${child.errno}）`);
    console.error('  可能原因：Windows 封鎖網路下載的檔案（Mark-of-the-Web）或防毒軟體攔截。');
    console.error('  請改用管理員 PowerShell 執行：');
    console.error(`    Unblock-File -LiteralPath "${bin}"`);
    console.error('  或重新安裝：npm i -g speakdrill@latest --force');
    process.exit(1);
  }
}

child.on('error', (err) => {
  console.error(`[speakdrill] 啟動失敗：${err.message}`);
  process.exit(1);
});
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 1);
});