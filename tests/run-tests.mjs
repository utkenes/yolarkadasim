import { execFileSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, '.test-dist');
const tscCli = path.join(rootDir, 'node_modules', 'typescript', 'bin', 'tsc');

if (existsSync(outDir)) {
    rmSync(outDir, { recursive: true, force: true });
}

try {
    execFileSync(
        process.execPath,
        [
            tscCli,
            path.join(rootDir, 'tests', 'algorithms.test.ts'),
            path.join(rootDir, 'tests', 'basePoolEngineV2.test.ts'),
            '--outDir',
            outDir,
            '--rootDir',
            rootDir,
            '--module',
            'commonjs',
            '--target',
            'es2020',
            '--esModuleInterop',
            '--skipLibCheck',
        ],
        { stdio: 'inherit', cwd: rootDir }
    );

    execFileSync(
        process.execPath,
        [
            '--test',
            path.join(outDir, 'tests', 'algorithms.test.js'),
            path.join(outDir, 'tests', 'basePoolEngineV2.test.js'),
        ],
        { stdio: 'inherit', cwd: rootDir }
    );
} finally {
    if (existsSync(outDir)) {
        rmSync(outDir, { recursive: true, force: true });
    }
}
