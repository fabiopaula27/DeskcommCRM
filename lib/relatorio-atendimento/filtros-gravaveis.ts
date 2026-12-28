import type { FiltrosDoRelatorio } from "./consulta";

/** Filtros sem from/to, só chaves definidas, em ordem fixa — é a chave de busca das sugestões guardadas. */
export function filtrosGravaveis(f: FiltrosDoRelatorio): Record<string, string> {
  const r: Record<string, string> = {};
  if (f.canal) r.canal = f.canal;
  if (f.setor_id) r.setor_id = f.setor_id;
  if (f.user_id) r.user_id = f.user_id;
  return r;
}
