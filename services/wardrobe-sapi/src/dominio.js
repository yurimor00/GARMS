// Valores fixos do domínio, iguais aos da BD (migração V001) e do contrato (contracts/wardrobe-sapi.yaml).
// Não vêm de tabelas: são o SET Peca.estacao e o ENUM dos estilos. Se a BD mudar, muda aqui também.

// SET('primavera', 'verao', 'outono', 'inverno') de Peca.estacao (schema Estacao do contrato)
export const ESTACOES = Object.freeze(['primavera', 'verao', 'outono', 'inverno']);

// ENUM dos estilos (EstiloUtilizador.estilo, Conjunto.codigoEstilo; schema Estilo do contrato)
export const ESTILOS = Object.freeze(['casual', 'minimalista', 'classico', 'elegante', 'desportivo', 'streetwear', 'boho']);
