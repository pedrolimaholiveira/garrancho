const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const TEMAS = require('./palavras.js');

const PORT = process.env.PORT || 3000;
const SPEED = Number(process.env.SPEED) || 1; // só para testes: acelera os relógios
const MAX_JOGADORES = 30;
const MAX_SALAS = 500;
const T_ESCOLHA = 15000, T_RESULTADO = 7000;
const T_DESENHISTA_FORA = 10000, T_REMOVER = 5 * 60000, T_TROCAR_DONO = 60000;

// ---------- arquivos ----------
const ARQUIVOS = {
  '/': ['index.html', 'text/html; charset=utf-8', 'no-cache'],
  '/fonte.woff2': ['fonte.woff2', 'font/woff2', 'public, max-age=604800'],
};
const servidor = http.createServer((req, res) => {
  const rota = (req.url || '/').split('?')[0];
  if (rota === '/saude') { res.writeHead(200); return res.end('ok'); }
  const arq = Object.hasOwn(ARQUIVOS, rota) ? ARQUIVOS[rota] : null;
  if (!arq) { res.writeHead(404); return res.end('Página não encontrada'); }
  fs.readFile(path.join(__dirname, arq[0]), (erro, dados) => {
    if (erro) { res.writeHead(500); return res.end('Arquivo ausente: ' + arq[0]); }
    res.writeHead(200, { 'Content-Type': arq[1], 'Cache-Control': arq[2], 'X-Content-Type-Options': 'nosniff' });
    res.end(dados);
  });
});

// ---------- utilidades ----------
const salas = new Map();
const espera = (fn, ms) => setTimeout(fn, ms / SPEED);
const limpa = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const simples = (s) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
const comEspacos = (s) => ` ${s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()} `;
const int = (v, a, b, padrao) => (Number.isFinite(v) ? Math.min(b, Math.max(a, Math.round(v))) : padrao);
function embaralha(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function distancia(a, b) {
  let ant = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const at = [i];
    for (let j = 1; j <= b.length; j++) at[j] = Math.min(ant[j] + 1, at[j - 1] + 1, ant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    ant = at;
  }
  return ant[b.length];
}
function novoCodigo() {
  const letras = 'ABCDEFGHJKMNPQRSTUVWXYZ';
  let c;
  do { c = Array.from({ length: 4 }, () => letras[crypto.randomInt(letras.length)]).join(''); } while (salas.has(c));
  return c;
}

// ---------- envio ----------
const manda = (j, m) => { if (j.ws && j.ws.readyState === 1) j.ws.send(JSON.stringify(m)); };
const todos = (s, m, filtro) => { for (const j of s.jogadores.values()) if (!filtro || filtro(j)) manda(j, m); };
const ativos = (s) => [...s.jogadores.values()].filter((j) => j.ws);
const aviso = (s, texto, tipo = 'info') => todos(s, { t: 'chat', tipo, texto });

function mascara(s) {
  return [...s.palavra].map((c, i) => (/[\p{L}\p{N}]/u.test(c) && !s.dicas.has(i) ? '_' : c)).join('');
}
function estado(s) {
  const base = {
    t: 'estado', fase: s.fase, dono: s.dono, desenhista: s.desenhista, volta: s.volta,
    resta: s.fim ? Math.max(0, (s.fim - Date.now()) * SPEED) : 0, total: s.duracao, config: { ...s.config, palavras: [], nPalavras: s.config.palavras.length },
    tema: ['desenho', 'resultado'].includes(s.fase) ? s.tema : null, motivo: s.motivo,
    jogadores: [...s.jogadores.values()].map((j) => ({ id: j.id, nome: j.nome, pontos: j.pontos, on: !!j.ws, acertou: j.acertou, ganho: j.ganho })),
  };
  for (const j of ativos(s)) {
    const m = { ...base };
    if (j.id === s.dono) m.config = { ...m.config, palavras: s.config.palavras };
    if (s.fase === 'escolha' && j.id === s.desenhista) m.opcoes = s.opcoes.map((o) => ({ palavra: o.palavra, tema: o.tema }));
    if (s.fase === 'desenho') {
      if (j.id === s.desenhista || j.acertou) m.palavra = s.palavra;
      else m.mascara = mascara(s);
    }
    if (s.fase === 'resultado') m.palavra = s.palavra;
    manda(j, m);
  }
}

// ---------- partida ----------
function para(s) { for (const k of ['relogio', 'dica1', 'dica2', 'esperaDes']) { clearTimeout(s[k]); s[k] = null; } }
function fase(s, nome, ms, depois) {
  para(s);
  s.fase = nome; s.duracao = ms; s.fim = ms ? Date.now() + ms / SPEED : 0;
  if (ms) s.relogio = espera(depois, ms);
}
function sorteia(s) {
  const custom = s.config.palavras.map((palavra) => ({ palavra, tema: 'Palavras da turma' }));
  const banco = s.config.temas.flatMap((tema) => TEMAS[tema].map((palavra) => ({ palavra, tema })));
  const tudo = [...banco, ...custom];
  let livres = tudo.filter((o) => !s.usadas.has(simples(o.palavra)));
  if (livres.length < 3) { s.usadas.clear(); livres = tudo; }
  embaralha(livres);
  // Prefere uma opção de cada tema, para a escolha variar.
  const escolha = [], temas = new Set(), palavras = new Set();
  for (const repete of [false, true]) for (const o of livres) {
    if (escolha.length >= 3) break;
    if (palavras.has(simples(o.palavra)) || (!repete && temas.has(o.tema))) continue;
    escolha.push(o); temas.add(o.tema); palavras.add(simples(o.palavra));
  }
  return escolha;
}
function comeca(s) {
  for (const j of s.jogadores.values()) { j.pontos = 0; j.ganho = 0; j.acertou = false; }
  s.volta = 1; s.fila = embaralha(ativos(s).map((j) => j.id));
  todos(s, { t: 'novaPartida' });
  proximo(s);
}
function proximo(s) {
  if (ativos(s).length < 2) return termina(s, 'Sobrou só uma pessoa na sala.');
  let id = null;
  while (id === null) {
    if (!s.fila.length) {
      if (s.volta >= s.config.voltas) return termina(s, '');
      s.volta++; s.fila = embaralha(ativos(s).map((j) => j.id));
    }
    const cand = s.jogadores.get(s.fila.shift());
    if (cand && cand.ws) id = cand.id;
  }
  s.desenhista = id; s.opcoes = sorteia(s); s.tracos = []; s.pontosTraco = 0; s.palavra = ''; s.motivo = '';
  for (const j of s.jogadores.values()) { j.acertou = false; j.ganho = 0; }
  fase(s, 'escolha', T_ESCOLHA, () => escolhe(s, 0));
  todos(s, { t: 'tracos', lista: [] });
  estado(s);
}
function escolhe(s, i) {
  const o = s.opcoes[i];
  s.palavra = o.palavra; s.tema = o.tema; s.usadas.add(simples(o.palavra)); s.dicas = new Set(); s.apressou = false;
  const ms = s.config.tempo * 1000;
  fase(s, 'desenho', ms, () => resultado(s, 'O tempo acabou.'));
  const letras = [...s.palavra].map((c, k) => k).filter((k) => /[\p{L}\p{N}]/u.test([...s.palavra][k]));
  const dica = () => {
    const ocultas = letras.filter((k) => !s.dicas.has(k));
    s.dicas.add(ocultas[crypto.randomInt(ocultas.length)]); estado(s);
  };
  if (letras.length >= 4) s.dica1 = espera(dica, ms * 0.5);
  if (letras.length >= 6) s.dica2 = espera(dica, ms * 0.75);
  estado(s);
}
function resultado(s, motivo) {
  const des = s.jogadores.get(s.desenhista);
  const outros = ativos(s).filter((j) => j !== des);
  const certos = [...s.jogadores.values()].filter((j) => j.acertou).length;
  if (des && certos) { des.ganho = Math.round(200 * Math.min(1, certos / Math.max(1, outros.length))); des.pontos += des.ganho; }
  s.motivo = motivo;
  fase(s, 'resultado', T_RESULTADO, () => proximo(s));
  estado(s);
}
function termina(s, motivo) { s.motivo = motivo; s.desenhista = null; fase(s, 'fim', 0); estado(s); }
function confereAcertos(s) {
  if (s.fase !== 'desenho') return;
  const outros = ativos(s).filter((j) => j.id !== s.desenhista);
  const certos = outros.filter((j) => j.acertou).length;
  if (outros.length && certos === outros.length) return resultado(s, 'Todo mundo acertou!');
  // Turma grande: quando metade já acertou, o resto tem no máximo 20 segundos.
  const resta = (s.fim - Date.now()) * SPEED;
  if (!s.apressou && outros.length >= 4 && certos >= outros.length / 2 && resta > 20000) {
    s.apressou = true;
    clearTimeout(s.relogio); clearTimeout(s.dica1); clearTimeout(s.dica2);
    s.fim = Date.now() + 20000 / SPEED;
    s.relogio = espera(() => resultado(s, 'O tempo acabou.'), 20000);
    aviso(s, 'Metade já acertou. Faltam 20 segundos!');
  }
}
function palpite(s, j, texto) {
  const jogando = s.fase === 'desenho';
  if (jogando && j.id === s.desenhista) return;
  const m = { t: 'chat', tipo: 'fala', id: j.id, nome: j.nome, texto };
  if (!jogando) return todos(s, m);
  // Quem já acertou conversa só com quem também já sabe a palavra.
  if (j.acertou) return todos(s, { ...m, tipo: 'segredo' }, (o) => o.acertou || o.id === s.desenhista);
  const a = simples(texto), b = simples(s.palavra);
  if (a === b) {
    const primeiro = ![...s.jogadores.values()].some((o) => o.acertou);
    const frac = Math.max(0, (s.fim - Date.now()) * SPEED) / (s.config.tempo * 1000);
    j.acertou = true; j.ganho = 100 + Math.round(200 * frac) + (primeiro ? 50 : 0); j.pontos += j.ganho;
    aviso(s, `${j.nome} acertou!`, 'acerto');
    confereAcertos(s);
    if (s.fase === 'desenho') estado(s);
    return;
  }
  if (b.length >= 4 && distancia(a.slice(0, 60), b) <= (b.length >= 8 ? 2 : 1)) return manda(j, { t: 'chat', tipo: 'quase', texto: `"${texto}" está quase lá!` });
  // Frase que contém a resposta: avisa só quem escreveu, para não entregar a palavra.
  if (comEspacos(texto).includes(comEspacos(s.palavra))) return manda(j, { t: 'chat', tipo: 'quase', texto: 'Quase! Escreva só a palavra, sem mais nada.' });
  todos(s, m);
}

// ---------- desenho ----------
const COR = /^#[0-9a-f]{6}$/i;
function risco(s, j, o) {
  if (s.fase !== 'desenho' || j.id !== s.desenhista || !o || typeof o !== 'object') return;
  const pts = (p) => Array.isArray(p) && p.length % 2 === 0 && p.length <= 600 && p.every(Number.isFinite) ? p.map((v) => int(v, -50, 850, 0)) : null;
  let limpo = null;
  const ult = s.tracos[s.tracos.length - 1];
  if (s.tracos.length > 3000 || s.pontosTraco > 120000) { if (o.k !== 'u') return; }
  if (o.k === 'b' && COR.test(o.c)) {
    const p = pts(o.p); if (!p || p.length !== 2) return;
    limpo = { k: 'b', c: o.c, s: int(o.s, 1, 60, 6), p }; s.tracos.push({ ...limpo, p: [...p] });
  } else if (o.k === 'm' && ult && ult.k === 'b') {
    const p = pts(o.p); if (!p || !p.length) return;
    limpo = { k: 'm', p }; ult.p.push(...p); s.pontosTraco += p.length;
  } else if (o.k === 'f' && COR.test(o.c)) {
    const p = pts(o.p); if (!p || p.length !== 2) return;
    limpo = { k: 'f', c: o.c, p }; s.tracos.push(limpo);
  } else if (o.k === 'c') { limpo = { k: 'c' }; s.tracos.push(limpo); }
  else if (o.k === 'u' && ult) { limpo = { k: 'u' }; s.tracos.pop(); }
  if (limpo) todos(s, { t: 'risco', o: limpo }, (x) => x !== j);
}

// ---------- salas ----------
function criaSala() {
  const s = {
    codigo: novoCodigo(), jogadores: new Map(), dono: null, fase: 'lobby', volta: 0, fila: [], usadas: new Set(),
    tracos: [], dicas: new Set(), palavra: '', desenhista: null, duracao: 0, fim: 0, motivo: '',
    config: { temas: Object.keys(TEMAS), tempo: 60, voltas: 1, palavras: [] },
  };
  salas.set(s.codigo, s);
  return s;
}
function entra(ws, s, m) {
  let j = typeof m.chave === 'string' ? [...s.jogadores.values()].find((x) => x.chave === m.chave) : null;
  const nome = limpa(m.nome, 14) || 'Sem nome';
  const avatar = typeof m.avatar === 'string' && m.avatar.length <= 16000 && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(m.avatar) ? m.avatar : '';
  if (j) {
    clearTimeout(j.sai); clearTimeout(j.trocaDono);
    if (j.ws) { const velho = j.ws; velho.jogador = null; velho.send(JSON.stringify({ t: 'outraAba' })); velho.close(); }
    j.ws = ws;
    if (j.id === s.desenhista) clearTimeout(s.esperaDes);
  } else {
    if (s.jogadores.size >= MAX_JOGADORES) return ws.send(JSON.stringify({ t: 'erro', texto: `Esta sala já está cheia (${MAX_JOGADORES} pessoas).` }));
    const nomes = new Set([...s.jogadores.values()].map((x) => x.nome));
    let unico = nome; for (let n = 2; nomes.has(unico); n++) unico = `${nome} ${n}`;
    j = { id: crypto.randomBytes(4).toString('hex'), chave: crypto.randomBytes(16).toString('hex'), nome: unico, avatar, pontos: 0, ganho: 0, acertou: false, ws };
    s.jogadores.set(j.id, j);
    if (!s.dono) s.dono = j.id;
    if (!['lobby', 'fim'].includes(s.fase)) s.fila.push(j.id);
    todos(s, { t: 'avatares', lista: { [j.id]: avatar } }, (x) => x !== j);
    aviso(s, `${j.nome} entrou na sala.`);
  }
  ws.sala = s; ws.jogador = j;
  manda(j, { t: 'entrou', id: j.id, chave: j.chave, codigo: s.codigo, temas: Object.fromEntries(Object.entries(TEMAS).map(([k, v]) => [k, v.length])) });
  manda(j, { t: 'avatares', lista: Object.fromEntries([...s.jogadores.values()].map((x) => [x.id, x.avatar])) });
  manda(j, { t: 'tracos', lista: s.tracos });
  estado(s);
}
function novoDono(s) {
  const c = ativos(s)[0];
  if (c && c.id !== s.dono) { s.dono = c.id; aviso(s, `${c.nome} agora comanda a sala.`); }
}
function remove(s, j) {
  clearTimeout(j.sai); clearTimeout(j.trocaDono);
  s.jogadores.delete(j.id);
  if (!s.jogadores.size) { para(s); salas.delete(s.codigo); return; }
  if (s.dono === j.id) { novoDono(s); if (!s.jogadores.has(s.dono)) s.dono = [...s.jogadores.keys()][0]; }
  if (j.id === s.desenhista && ['escolha', 'desenho'].includes(s.fase)) return desistiu(s);
  confereAcertos(s); estado(s);
}
function desistiu(s) {
  if (s.fase === 'escolha') return proximo(s);
  if (s.fase === 'desenho') resultado(s, 'Quem desenhava saiu da sala.');
}
function caiu(ws) {
  const j = ws.jogador, s = ws.sala;
  if (!j || j.ws !== ws) return;
  j.ws = null;
  j.sai = setTimeout(() => remove(s, j), T_REMOVER);
  if (s.dono === j.id) j.trocaDono = setTimeout(() => { novoDono(s); estado(s); }, T_TROCAR_DONO);
  if (j.id === s.desenhista) { clearTimeout(s.esperaDes); s.esperaDes = espera(() => { if (!j.ws && s.desenhista === j.id) desistiu(s); }, T_DESENHISTA_FORA); }
  confereAcertos(s); estado(s);
}

function trata(ws, m) {
  if (m.t === 'oi') return;
  if (!ws.jogador) {
    if (m.t === 'criar') {
      if (salas.size >= MAX_SALAS) return ws.send(JSON.stringify({ t: 'erro', texto: 'O servidor está cheio. Tente de novo mais tarde.' }));
      return entra(ws, criaSala(), m);
    }
    if (m.t === 'entrar') {
      const s = salas.get(limpa(m.codigo, 4).toUpperCase());
      if (!s) return ws.send(JSON.stringify({ t: 'erro', semSala: true, texto: 'Esta sala não existe mais. Confira o código ou crie uma sala nova.' }));
      return entra(ws, s, m);
    }
    return;
  }
  const s = ws.sala, j = ws.jogador, dono = s.dono === j.id;
  switch (m.t) {
    case 'risco': return risco(s, j, m.o);
    case 'palpite': { const x = limpa(m.texto, 80); if (x) palpite(s, j, x); return; }
    case 'escolher': if (s.fase === 'escolha' && j.id === s.desenhista && s.opcoes[m.i]) escolhe(s, m.i); return;
    case 'config': {
      if (!dono || s.fase !== 'lobby' || !m.config) return;
      const c = m.config;
      if (Array.isArray(c.temas)) s.config.temas = Object.keys(TEMAS).filter((x) => c.temas.includes(x));
      if ([45, 60, 80, 100].includes(c.tempo)) s.config.tempo = c.tempo;
      if ([1, 2, 3].includes(c.voltas)) s.config.voltas = c.voltas;
      if (Array.isArray(c.palavras)) {
        const vistas = new Set();
        s.config.palavras = c.palavras.slice(0, 200).map((p) => limpa(p, 30)).filter((p) => { const k = simples(p); return k && !vistas.has(k) && vistas.add(k); });
      }
      return estado(s);
    }
    case 'comecar': {
      if (!dono || !['lobby', 'fim'].includes(s.fase)) return;
      if (ativos(s).length < 2) return manda(j, { t: 'erro', texto: 'Convide pelo menos mais uma pessoa.' });
      if (!s.config.temas.length && s.config.palavras.length < 3) return manda(j, { t: 'erro', texto: 'Escolha um tema ou escreva pelo menos 3 palavras.' });
      return comeca(s);
    }
    case 'voltarLobby': if (dono && s.fase === 'fim') { s.fase = 'lobby'; estado(s); } return;
    case 'tirar': {
      const alvo = s.jogadores.get(m.id);
      if (!dono || !alvo || alvo === j) return;
      const w = alvo.ws; alvo.ws = null;
      if (w) { w.jogador = null; w.send(JSON.stringify({ t: 'tirado' })); w.close(); }
      aviso(s, `${alvo.nome} saiu da sala.`);
      return remove(s, alvo);
    }
    case 'sair': { j.ws = null; ws.jogador = null; aviso(s, `${j.nome} saiu da sala.`); remove(s, j); return ws.close(); }
  }
}

const wss = new WebSocketServer({ server: servidor, maxPayload: 32 * 1024 });
wss.on('connection', (ws) => {
  ws.vivo = true; ws.cota = 120; ws.ultima = Date.now();
  ws.on('pong', () => { ws.vivo = true; });
  ws.on('error', () => {});
  ws.on('close', () => caiu(ws));
  ws.on('message', (dados) => {
    const agora = Date.now();
    ws.cota = Math.min(120, ws.cota + (agora - ws.ultima) * 0.06); ws.ultima = agora; // ~60 mensagens por segundo
    if (ws.cota < 1) return;
    ws.cota--;
    let m; try { m = JSON.parse(dados); } catch { return; }
    if (!m || typeof m !== 'object') return;
    try { trata(ws, m); } catch (e) { console.error('Erro ao tratar mensagem:', e); }
  });
});
setInterval(() => {
  for (const ws of wss.clients) { if (!ws.vivo) { ws.terminate(); continue; } ws.vivo = false; ws.ping(); }
}, 20000);

servidor.listen(PORT, '0.0.0.0', () => {
  console.log(`Garrancho no ar: http://localhost:${PORT}`);
  for (const r of Object.values(os.networkInterfaces()).flat()) if (r && r.family === 'IPv4' && !r.internal) console.log(`No mesmo Wi-Fi, abra no celular: http://${r.address}:${PORT}`);
});
