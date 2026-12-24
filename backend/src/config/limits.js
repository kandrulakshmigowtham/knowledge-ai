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

  // Splitting saved text into chunks for search (see utils/chunker.js for the reasoning).
  chunkSize: 1000, // largest chunk, in characters (about 250 tokens)
  chunkOverlap: 150, // characters repeated at the start of the next chunk

  // Chunks sent to the embedding model in one request.
  embeddingBatchSize: 16,

  // Search
  searchDefaultLimit: 5, // chunks returned when the request does not say
  searchMaxLimit: 20,
  searchQueryMaxChars: 1000,

  // Answering questions
  queryContextChunks: 5, // chunks given to the model as context (about 5000 characters)
  queryMaxContextChunks: 8,
};
