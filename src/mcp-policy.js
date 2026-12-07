/**
 * MCP 工具权限：全局 allow/deny 与按客户端名的列表取交集。
 * 未配置客户端权限时，所有客户端沿用全局结果；配置了但客户端无条目时也沿用全局结果（默认不误伤）。
 */
export function buildToolPolicy({ toolNames = [], allow = [], deny = [], clientPermissions = null, clientName = 'unknown' } = {}) {
  const all = [...new Set(toolNames)];
  const base = new Set(allow.length ? all.filter((n) => allow.includes(n)) : all);
  for (const name of deny) base.delete(name);
  let effective = base;
  if (clientPermissions && typeof clientPermissions === 'object') {
    const entry = clientPermissions[clientName] ?? clientPermissions['*'];
    if (Array.isArray(entry)) effective = new Set([...base].filter((n) => entry.includes(n)));
  }
  return {
    clientName,
    allowed: effective,
    restricted: effective.size !== all.length,
    unknownToolNames: [...new Set([...allow, ...deny])].filter((n) => !all.includes(n)),
  };
}

export function isToolAllowed(policy, name) {
  return Boolean(policy?.allowed?.has(name));
}
