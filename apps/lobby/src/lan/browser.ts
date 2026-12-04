// spec: docs/specs/networking/lobby.md#offline-lan-play
import { encode } from '@botzin/codec/msgpack';
import { lanAddress } from '@botzin/transport/lan';

import type { lanRegistry } from './discovery.ts';

const COPY = {
  br: {
    empty:
      'Nenhum anfitrião encontrado. Conecte-se à mesma rede do anfitrião e atualize a lista.',
    join: 'Entrar',
    list: 'Salas na rede local',
    open: 'Abrir servidor',
    refresh: 'Atualizar',
    relay: 'Criar sala pelo retransmissor local',
    trust:
      'Escolha um anfitrião que você conhece. O jogo será aberto no endereço HTTPS desse dispositivo.'
  },
  en: {
    empty:
      'No hosts found. Connect to the same network as the host and refresh the list.',
    join: 'Join',
    list: 'Local network rooms',
    open: 'Open host',
    refresh: 'Refresh',
    relay: 'Create a room using the local relay',
    trust:
      'Choose a host you recognize. The game opens at the HTTPS address of that device.'
  }
};

/** Lists observed rooms on a loopback-only page. A click is the only way to open another origin. */
export const discoveryPage = (
  request: Request,
  hosts: ReturnType<ReturnType<typeof lanRegistry>['list']>,
  port: number,
  gameOrigin = 'https://botzin.assisr.com'
) => {
  const url = new URL(request.url);
  if (url.host !== '127.0.0.1:' + String(port))
    return new Response(null, { status: 404 });
  if (url.pathname === '/rooms') {
    const origin = request.headers.get('origin');
    const caller = origin && URL.canParse(origin) ? new URL(origin) : null;
    if (
      !caller ||
      !(
        origin === gameOrigin ||
        ['127.0.0.1', 'localhost'].includes(caller.hostname) ||
        (caller.protocol === 'https:' &&
          hosts.some(
            (host) =>
              lanAddress(caller.hostname) &&
              caller.origin === `https://${host.address}:${String(host.port)}`
          ))
      )
    )
      return new Response(null, { status: 403 });
    const headers = {
      'access-control-allow-methods': 'GET',
      'access-control-allow-origin': caller.origin,
      'access-control-allow-private-network': 'true',
      'cache-control': 'no-store',
      vary: 'Origin'
    };
    if (request.method === 'OPTIONS')
      return new Response(null, { headers, status: 204 });
    if (request.method === 'GET')
      return new Response(
        encode(
          hosts.flatMap((host) =>
            [...host.rooms.values()].map(({ channel, id, name }) => ({
              address: host.address,
              channel,
              id,
              name,
              port: host.port
            }))
          )
        ),
        { headers: { ...headers, 'content-type': 'application/msgpack' } }
      );
  }
  if (url.pathname !== '/' || request.method !== 'GET')
    return new Response(null, { status: 404 });
  const lang = url.searchParams.get('lang') === 'br' ? 'br' : 'en';
  const copy = COPY[lang];
  const rows = hosts
    .map((host) => {
      const destination = new URL(
        `https://${host.address}:${String(host.port)}/${lang}/game`
      );
      const relay = new URL(destination);
      relay.searchParams.set('relay', '/classic-relay');
      const rooms = [...host.rooms.values()]
        .map((room) => {
          const invite = new URL(destination);
          invite.searchParams.set('lobby', room.id);
          invite.searchParams.set('channel', String(room.channel));
          return `<li><a href="${Bun.escapeHTML(invite.href)}">${copy.join} · ${Bun.escapeHTML(room.name)}</a></li>`;
        })
        .join('');
      return `<section><h2>${Bun.escapeHTML(host.name)}</h2><p>${destination.host}</p>
        <p><a href="${destination.href}">${copy.open}</a> · <a href="${relay.href}">${copy.relay}</a></p><ul>${rooms}</ul></section>`;
    })
    .join('');
  const html = `<!doctype html>
<html lang="${lang === 'br' ? 'pt-BR' : 'en'}">
<head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${copy.list}</title>
  <style>
    body { font: 1rem/1.5 system-ui; max-width: 40rem; padding: 1rem; margin: auto; color: #172331 }
    section { border-top: 1px solid #adb5be } a { color: #175394 } li { margin: .5rem 0 }
  </style>
</head>
<body><main>
  <h1>${copy.list}</h1><p>${copy.trust}</p>
  ${rows || `<p>${copy.empty}</p>`}
  <p><a href="?lang=${lang}">${copy.refresh}</a></p>
</main></body></html>`;
  return new Response(html, {
    headers: {
      'cache-control': 'no-store',
      'content-security-policy':
        "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      'content-type': 'text/html; charset=utf-8',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff'
    }
  });
};
