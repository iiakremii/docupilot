/** A paragraph-sized piece of a document, with its location. */
export interface Block {
  text: string;
  page: number | null;
  heading: string;
}
export type Chunk = Block;

export interface Passage extends Chunk {
  chunkId: number;
  docId: number;
  docName: string;
  ord: number;
}

export interface Hit extends Passage {
  score: number;
  via: string[];
}

export interface DocumentInfo {
  id: number;
  name: string;
  chunks: number;
  pages: number | null;
  createdAt: string;
}
