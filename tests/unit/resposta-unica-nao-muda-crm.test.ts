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

  it('a elegibilidade recebe a dispensa só quando o sinalizador é true', () => {
    const chamadas = SRC.split('decidirElegibilidadeDaConversa(pool, {').slice(1);
    expect(chamadas).toHaveLength(2);
    for (const c of chamadas) {
      expect(c.slice(0, c.indexOf('});'))).toMatch(
        /coberturaUnica(,|: input\.respostaUnicaDeCobertura === true,)/,
      );
    }
  });

  it('o gate dispensa SÓ force_human, silêncio e dono humano (comportamento em gate.test.ts)', () => {
    const gate = readFileSync(join(process.cwd(), 'lib/ai/elegibilidade/gate.ts'), 'utf8');
    const dispensas = gate.split('\n').filter((l) => /!cobertura &&/.test(l));
    expect(dispensas.map((l) => l.trim())).toEqual([
      'if (!cobertura && e.forceHuman) {',
      'if (!cobertura && silenciadoAgora(e.botSilencedUntil, e.agora)) {',
      'if (!cobertura && e.assigneeKind === "user") {',
    ]);
  });

  it('pedido de humano é pulado sob o sinalizador; STOP/opt-out não', () => {
    const blocos = SRC.split('\n').filter((l) => l.includes('detectHumanHandoffRequest(texto)'));
    expect(blocos.length).toBeGreaterThanOrEqual(2);
    // o if que abre cada detecção de pedido de humano (automático e assistido) exige !cobertura
    expect(SRC).toMatch(/!preview &&\s*!input\.respostaUnicaDeCobertura &&\s*inboundsPendentes\.some\(/);
    expect(SRC).toMatch(/!args\.coberturaUnica &&\s*inboundsPendentes\.some\(/);
    for (const l of SRC.split('\n').filter((x) => /detectAmbiguousOptOut\(|detectOptOut\(/.test(x))) {
      expect(l).not.toMatch(/cobertura/i);
    }
  });

  it('a cobertura falha fechada quando a elegibilidade não é lida', () => {
    expect(SRC).toMatch(/if \(input\.respostaUnicaDeCobertura === true\) return;/);
    expect(SRC).toMatch(/if \(coberturaUnica\) return;/);
    expect(SRC).toMatch(/if \(coberturaUnica && elegib === null\)/);
    expect(SRC).toMatch(/if \(input\.respostaUnicaDeCobertura === true && elegib === null\)/);
  });
});

describe('resposta única não escala o comercial', () => {
  it('antes do modelo: sob o sinalizador, encerra calado sem aviso nem handoff', () => {
    const i = SRC.indexOf('async function escalarComercialAntesDoModelo(');
    const corpo = SRC.slice(i, SRC.indexOf('\n}\n', i));
    const gate = corpo.indexOf('if (coberturaUnica) {');
    expect(gate).toBeGreaterThan(-1);
    expect(gate).toBeLessThan(corpo.indexOf('avisarLeadLendoOContato('));
    expect(gate).toBeLessThan(corpo.indexOf('performHumanHandoff('));
    expect(SRC).toMatch(/escalarComercialAntesDoModelo\(pool, deps, job, \{[\s\S]{0,200}\}, coberturaUnica\)/);
  });

  it('veto comercial da resposta: sob o sinalizador, sem aviso nem handoff', () => {
    const i = SRC.indexOf('const passarComercialParaEquipe = async');
    const corpo = SRC.slice(i, SRC.indexOf('\n  };\n', i));
    const gate = corpo.indexOf('if (input.respostaUnicaDeCobertura) {');
    expect(gate).toBeGreaterThan(-1);
    expect(gate).toBeLessThan(corpo.indexOf('avisarLeadDaEscalacao('));
    expect(gate).toBeLessThan(corpo.indexOf('performHumanHandoff('));
  });
});
