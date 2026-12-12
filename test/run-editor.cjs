const { runTests } = require('@vscode/test-electron');
const { existsSync } = require('node:fs');
const path = require('node:path');
const mac = '/Applications/Visual Studio Code.app/Contents/MacOS/Code';

runTests({
  vscodeExecutablePath: process.env.VSCODE_EXECUTABLE_PATH || (existsSync(mac) ? mac : undefined),
  extensionDevelopmentPath: path.resolve(__dirname, '..'),
  extensionTestsPath: require.resolve('./editor.cjs'),
  launchArgs: ['--disable-extensions', '--disable-telemetry', '--new-window']
}).catch(error => { console.error(error); process.exitCode = 1; });
