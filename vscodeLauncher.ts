//ServerHost-side helper: launch VS Code using the command configured in pxseed package manager.

import { spawn } from 'child_process';

export async function launchVscodeCommand(command: string) {
    let cmd = typeof command === 'string' ? command.trim() : '';
    if (cmd === '') {
        throw new Error('VS Code launch command is empty.');
    }
    let child = spawn(cmd, {
        shell: true,
        detached: true,
        stdio: 'ignore',
        windowsHide: true
    });
    await new Promise<void>((resolve, reject) => {
        let settled = false;
        let timer = setTimeout(() => {
            if (!settled) {
                settled = true;
                resolve();
            }
        }, 500);
        child.once('error', (err) => {
            if (!settled) {
                settled = true;
                clearTimeout(timer);
                reject(err);
            }
        });
        child.once('spawn', () => {
            if (!settled) {
                settled = true;
                clearTimeout(timer);
                resolve();
            }
        });
    });
    child.unref();
    return { pid: child.pid ?? -1 };
}
