// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
/**
 * annoprint/node: reading PDFs from Node, building replicas from the shipped template, and the
 * operations every surface (the CLI, an MCP server) dispatches over. The runtime-neutral parts
 * (schema, anchoring, sets, exports) are in the root entry, `annoprint`.
 */
export { readPdf, buildReplica, replicaTemplate } from './node-io';
export * from './operations';
