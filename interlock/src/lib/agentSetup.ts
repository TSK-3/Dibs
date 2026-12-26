import type { Pairing } from './pairingClient';

export const agentClients = {
  codex: { label: 'OpenAI Codex', location: '~/.codex/config.toml', docs: 'https://developers.openai.com/codex/mcp' },
  claude: { label: 'Claude Code', location: '.mcp.json', docs: 'https://code.claude.com/docs/en/mcp' },
  opencode: { label: 'OpenCode', location: 'opencode.json', docs: 'https://opencode.ai/docs/mcp-servers/' },
  copilot: { label: 'GitHub Copilot · VS Code', location: '.vscode/mcp.json', docs: 'https://code.visualstudio.com/docs/copilot/customization/mcp-servers' },
  cursor: { label: 'Cursor', location: '~/.cursor/mcp.json', docs: 'https://cursor.com/docs/context/mcp' },
  generic: { label: 'Other MCP client', location: 'Streamable HTTP settings', docs: null },
};

export type AgentClient = keyof typeof agentClients;

export function agentConfig(client: AgentClient, pairing: Pairing): string {
  const url = pairing.mcpUrl;
  const json = (value: object) => JSON.stringify(value, null, 2);

  switch (client) {
    case 'codex':
      return `[mcp_servers.interlock]\nurl = ${JSON.stringify(url)}\nbearer_token_env_var = "INTERLOCK_TOKEN"`;
    case 'claude':
      return json({
        mcpServers: { interlock: { type: 'http', url, headers: { Authorization: 'Bearer ${INTERLOCK_TOKEN}' } } },
      });
    case 'opencode':
      return json({
        mcp: { interlock: { type: 'remote', url, oauth: false, headers: { Authorization: 'Bearer {env:INTERLOCK_TOKEN}' } } },
      });
    case 'copilot':
      return json({
        inputs: [{ type: 'promptString', id: 'interlock-token', description: 'Interlock pairing token', password: true }],
        servers: { interlock: { type: 'http', url, headers: { Authorization: 'Bearer ${input:interlock-token}' } } },
      });
    case 'cursor':
      return json(pairing.config);
    case 'generic':
      return `URL: ${url}\nTransport: Streamable HTTP\nAuthorization: Bearer <your Interlock pairing token>`;
  }
}
