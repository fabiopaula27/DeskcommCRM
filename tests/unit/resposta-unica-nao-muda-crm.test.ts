/**
 * Cerca da resposta única de cobertura (alerta de lead sem resposta): o
 * sinalizador fura SÓ o portão de handoff, as ferramentas passam pela lista de
 * permitidas e o operador não é enfileirado. Os demais portões seguem.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = readFileSync(join(process.cwd(), 'lib/agent-engine/agent/inbound-turn.ts'), 'utf8');

function semHandoff(trecho: string): string[] {
  return trecho.split('\n').filter((l) => l.includes('isLeadInHandoff('));
}

describe('resposta única não muda o CRM', () => {
  it('todo portão de handoff no turno é condicionado ao sinalizador', () => {
    const linhas = semHandoff(SRC).filter((l) => /\bif \(/.test(l));
    expect(linhas.length).toBeGreaterThanOrEqual(2);
    for (const l of linhas) expect(l).toMatch(/!coberturaUnica &&|!input\.respostaUnicaDeCobertura &&/);
  });

  it('o payload lê o sinalizador e o repassa ao turno', () => {
    expect(SRC).toMatch(/const coberturaUnica = ehRespostaUnicaDeCobertura\(job\.payload\)/);
    expect(SRC).toMatch(/respostaUnicaDeCobertura: coberturaUnica/);
  });

  it('as ferramentas passam pelo filtro sob o sinalizador', () => {
    expect(SRC).toMatch(
      /input\.respostaUnicaDeCobertura\s*\?\s*filtrarRegistroParaRespostaUnica\(previewTools\)\s*:\s*previewTools/,
    );
  });

  it('o operador não é enfileirado na resposta única', () => {
    const i = SRC.indexOf('decidirSeEnfileiraOperador({');
    expect(SRC.slice(i - 300, i)).toMatch(/input\.respostaUnicaDeCobertura/);
  });

  it('elegibilidade, STOP e opt-out não dependem do sinalizador', () => {
    for (const l of SRC.split('\n').filter((x) => x.includes('decidirElegibilidadeDaConversa('))) {
      expect(l).not.toMatch(/cobertura/i);
    }
  });
});
