export interface TextEmbedder {
  /** Devolve um vetor por texto, na mesma ordem. */
  embed(texts: string[]): Promise<number[][]>;
}
