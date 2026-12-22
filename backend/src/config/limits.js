// Input and fetch limits shared across the backend.
export const limits = {
  noteMaxChars: 50000,
  titleMaxChars: 200,
  urlMaxChars: 2048,

  // Text extracted from a web page is cut off at this length.
  urlContentMaxChars: 200000,

  // Fetching web pages.
  fetchTimeoutMs: 15000, // total time for the whole fetch, including redirects
  fetchMaxBytes: 2 * 1024 * 1024, // largest response body we will download
  fetchMaxRedirects: 5,
};
