export interface TextGenerationRequest {
  /** Quem o modelo é e as regras que deve seguir (mensagem de sistema). */
  instructions: string;
  /** O pedido em si (mensagem do usuário). */
  prompt: string;
}

export interface TextGenerator {
  generate(request: TextGenerationRequest): Promise<string>;
}
