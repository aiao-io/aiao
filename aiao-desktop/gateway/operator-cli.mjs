import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { codingChoices, codingHistoryOptions, modelOptions } from './operator-config.mjs';
import { operatorGateway } from './operator.mjs';
import { tlsListenerOptions } from './tls-listener.mjs';

/** 只在输入输出均为终端时启动，不把配对码写入重定向日志或 URL。 */
async function main() {
  const { stdin: input, stdout: output } = process;
  if (!input.isTTY || !output.isTTY) throw new Error('Run the gateway in an interactive terminal without redirects.');
  const origin = process.env.AIAO_DESKTOP_ORIGIN ?? 'http://127.0.0.1:4411';
  const history = codingHistoryOptions(process.env);
  const tls = tlsListenerOptions(process.env);
  const port = process.env.AIAO_GATEWAY_LOOPBACK_PORT;
  if (port !== undefined && (!/^[1-9]\d{0,4}$/u.test(port) || Number(port) > 65535))
    throw new Error('AIAO_GATEWAY_LOOPBACK_PORT must be a TCP port (1–65535).');
  const socketPath = process.env.AIAO_SHELL_DOCKER_SOCKET;
  const imageId = process.env.AIAO_SHELL_IMAGE_ID;
  const shell = socketPath || imageId ? { socketPath, imageId } : undefined;
  const model = await modelOptions(process.env);
  const choices = model.apiKey || model.authToken ? codingChoices(process.env) : { models: [], efforts: [] };
  if ((model.apiKey || model.authToken) && !model.pairingCode)
    throw new Error('Set AIAO_GATEWAY_PAIRING_CODE in the operator environment or model environment file.');
  const gateway = await operatorGateway(origin, model.apiKey, {
    baseUrl: model.baseUrl,
    authToken: model.authToken,
    ...history,
    loopbackPort: port === undefined ? undefined : Number(port),
    tls,
    pairingCode: model.pairingCode,
    codingRoot: process.env.AIAO_CODING_WORKTREE,
    overlayRoot: process.env.AIAO_OVERLAY_WORKTREE,
    filesRoots: process.env.AIAO_FILES_ROOTS?.split(',')
      .map(path => path.trim())
      .filter(Boolean),
    models: choices.models,
    efforts: choices.efforts,
    shell
  });
  const address = tls ? `Gateway address: ${gateway.url}` : `Gateway port: ${new URL(gateway.url).port}`;
  const terminal = createInterface({ input, output, terminal: false });
  const quit = () => terminal.close();
  try {
    const enter = model.pairingCode ? 'enable fixed code' : 'replace code';
    output.write(`Desktop origin: ${origin}\n${address}\nEnter = ${enter}; revoke = disconnect; quit = stop.\n`);
    if (history.historyRoot && gateway.directory)
      output.write(`Session history: ${gateway.transcriptDirectory ?? gateway.directory} (retained after quit)\n`);
    const issue = () => {
      const code = gateway.issue();
      output.write(model.pairingCode ? 'Fixed pairing code enabled.\n' : `One-time code (60s): ${code}\n`);
    };
    issue();
    for (const event of ['SIGINT', 'SIGTERM']) process.once(event, quit);
    terminal.once('SIGINT', quit);
    terminal.on('line', line => {
      if (line.trim() === 'quit') return quit();
      if (line.trim() === 'revoke') {
        gateway.revoke();
        if (model.pairingCode) {
          output.write('Fixed pairing code disabled. Press Enter to enable it again.\n');
          return;
        }
      }
      issue();
    });
    await once(terminal, 'close');
  } finally {
    for (const event of ['SIGINT', 'SIGTERM']) process.off(event, quit);
    terminal.close();
    input.pause();
    await gateway.close();
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
