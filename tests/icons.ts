/** Stands in for the icons the viewer's build inlines: every icon is empty. */
export default new Proxy({}, { get: () => '' }) as Record<string, string>;
