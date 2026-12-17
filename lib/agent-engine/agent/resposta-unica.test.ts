import { describe, expect, it } from 'vitest';

import {
  FERRAMENTAS_DA_RESPOSTA_UNICA,
  ehRespostaUnicaDeCobertura,
  filtrarParaRespostaUnica,
  filtrarRegistroParaRespostaUnica,
} from './resposta-unica';
import { AGENT_TOOL_DEFS } from './inbound-turn';

const PROIBIDAS = [
  'update_lead_state',
  'request_human_handoff',
  'schedule_followup',
  'open_human_case',
  'provide_case_update',
  'save_lead_note',
  'send_template',
  'crm_move_stage',
  'crm_assign_lead',
  'calendar_book',
];

describe('resposta única de cobertura', () => {
  it('a lista só tem envio e consultas, todas existentes em AGENT_TOOL_DEFS', () => {
    expect(FERRAMENTAS_DA_RESPOSTA_UNICA).toContain('send_message');
    for (const nome of FERRAMENTAS_DA_RESPOSTA_UNICA) {
      expect(Object.keys(AGENT_TOOL_DEFS)).toContain(nome);
    }
    for (const nome of PROIBIDAS) expect(FERRAMENTAS_DA_RESPOSTA_UNICA).not.toContain(nome);
  });

  it('filtra lista de ferramentas mantendo só as permitidas', () => {
    const todas = [...FERRAMENTAS_DA_RESPOSTA_UNICA, ...PROIBIDAS].map((name) => ({ name }));
    expect(filtrarParaRespostaUnica(todas).map((t) => t.name).sort()).toEqual(
      [...FERRAMENTAS_DA_RESPOSTA_UNICA].sort(),
    );
  });

  it('filtra o registro do turno pela chave', () => {
    const reg: Record<string, number> = {};
    for (const n of [...FERRAMENTAS_DA_RESPOSTA_UNICA, ...PROIBIDAS]) reg[n] = 1;
    expect(Object.keys(filtrarRegistroParaRespostaUnica(reg)).sort()).toEqual(
      [...FERRAMENTAS_DA_RESPOSTA_UNICA].sort(),
    );
  });

  it('o sinalizador só vale com true literal', () => {
    expect(ehRespostaUnicaDeCobertura({ resposta_unica_de_cobertura: true })).toBe(true);
    expect(ehRespostaUnicaDeCobertura({ resposta_unica_de_cobertura: 'true' })).toBe(false);
    expect(ehRespostaUnicaDeCobertura({})).toBe(false);
    expect(ehRespostaUnicaDeCobertura(null)).toBe(false);
  });
});
