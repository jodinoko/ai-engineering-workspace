export const sourcesUrl = "/api/knowledge/sources";
export const indexCatalogUrl = "/api/knowledge/index/catalog";
export const indexJobsUrl = "/api/knowledge/index/jobs";

export const join = (folder, name) => [folder, name].filter(Boolean).join("/");
export const parent = (path) => path.split("/").slice(0, -1).join("/");
export const filename = (path) => path.split("/").pop();
export const documentUrl = (id, path) => `${sourcesUrl}/${id}/document?${new URLSearchParams({ path })}`;
