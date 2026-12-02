import { strict as assert } from 'node:assert';

import { waitFor } from './audio.ts';
import { createBrowser } from './browser.ts';

/** Exercises the actual directory, match URL, rollback transport and same-tab return with isolated browser profiles. */
const run = async (origin: string) => {
  const host = createBrowser({ realDisplay: true });
  const guest = createBrowser({ realDisplay: true });
  const browsers = [host, guest];
  const base = new URL('/en/game', origin).href;
  const name = JSON.stringify('Test room ' + crypto.randomUUID());
  const init = `(async()=>{const {createClassicNetwork}=await import('/src/classic-network/client.ts');window.room=createClassicNetwork({href:location.href,versions:{assets:'dev',client:'dev',sim:'dev'}});return true})()`;
  try {
    await Promise.all(
      browsers.map(async (browser) => {
        await browser.run(['open', base]);
        await browser.logAdapter();
        await browser.evaluate(init);
      })
    );
    const id = await host.evaluate<string>(
      `window.room.create(${name},'password','Host',{channel:1,map:'world_1',wind:false,bots:2,turnSeconds:18}).then(r=>r.id)`
    );
    assert.ok(id);
    assert.equal(
      await host.evaluate(`(async()=>{
      const {membershipKey}=await import('/src/classic-network/tab.ts');
      const child=window.open('about:blank','_blank');
      if(!child) throw Error('Cannot open second browsing context');
      try {
        return child.sessionStorage.getItem(membershipKey(window))!==null &&
          child.sessionStorage.getItem(membershipKey(child))===null;
      } finally { child.close(); }
    })()`),
      true
    );
    assert.equal(
      await guest.evaluate(
        `window.room.list(1).then(r=>r.find(x=>x.name===${name}&&x.locked)?.id)`
      ),
      id
    );
    await guest.evaluate(
      "window.room.channelSay(1,'Guest','Hello channel').then(()=>true)"
    );
    assert.equal(
      await host.evaluate(
        'window.room.channelMessages(1).then(lines=>lines.at(-1)?.text)'
      ),
      'Hello channel'
    );
    const args = JSON.stringify(id);
    assert.equal(
      await guest.evaluate(
        `window.room.join(${args},'wrong','Guest').then(()=>false,()=>true)`
      ),
      true
    );
    await guest.evaluate(
      `window.room.join(${args},'password','Guest').then(()=>true)`
    );
    assert.equal(
      await guest.evaluate('window.room.start().then(()=>false,()=>true)'),
      true
    );
    await guest.evaluate(
      "window.room.profile({team:1,botDef:'Bot02Shape',items:['UnknownShopItem']}).then(()=>true)"
    );
    assert.match(
      (await guest.evaluate<string>(
        "window.room.ready(true).then(()=>'',error=>error.message)"
      )) ?? '',
      /UnknownShopItem is unavailable/u
    );
    await guest.evaluate(
      "window.room.profile({team:1,botDef:'Bot02Shape',items:['AssaultRifle','SingleCannon','ShieldDrone']}).then(()=>true)"
    );
    await host.evaluate(
      "window.room.profile({team:2,botDef:'Bot01Shape',items:['GrenadeLauncher']}).then(()=>true)"
    );
    await host.evaluate("window.room.say('Hello room').then(()=>true)");
    assert.equal(
      await guest.evaluate(
        'window.room.poll().then(r=>r.messages.at(-1)?.nickname)'
      ),
      'Host'
    );
    await guest.evaluate('window.room.ready(true).then(()=>true)');
    await host.evaluate(
      "window.room.settings({channel:1,map:'world_1',wind:false,bots:2,turnSeconds:18}).then(()=>true)"
    );
    assert.equal(
      await guest.evaluate('window.room.poll().then(r=>r.players[1].ready)'),
      false
    );
    await Promise.all(
      browsers.map((browser) =>
        browser.evaluate('window.room.ready(true).then(()=>true)')
      )
    );
    await host.evaluate(
      'window.room.start().then(r=>{window.launch=r.matchUrl;return Boolean(window.launch)})'
    );
    await guest.evaluate(
      'window.room.poll().then(r=>{window.launch=r.matchUrl;return Boolean(window.launch)})'
    );
    const firstRound = await host.evaluate(
      "new URLSearchParams(new URL(window.launch).hash.slice(1)).get('r')"
    );
    for (const browser of browsers) {
      const kits = await browser.evaluate(
        "JSON.parse(new URL(window.launch).searchParams.get('roster'))"
      );
      assert.deepEqual(kits, [
        {
          botDef: 'Bot01Shape',
          items: ['GrenadeLauncher'],
          name: 'Host',
          team: 2
        },
        {
          botDef: 'Bot02Shape',
          items: ['AssaultRifle', 'SingleCannon', 'ShieldDrone'],
          name: 'Guest',
          team: 1
        }
      ]);
    }
    // Check both channel types on the exact transport selected by the released match path.
    const connect = `(async()=>{
      const {planTransport,gateIoOf}=await import('/src/scenes/match/net/select-transport.ts');
      const u=new URL(window.launch);
      const fragment=new URLSearchParams(u.hash.slice(1));
      const plan=planTransport({joining:true,relay:u.searchParams.get('relay')});
      if(plan instanceof Error) throw plan; window.transportKind=plan.info.transport;
      window.link=plan.connect({roomId:fragment.get('r'),secret:fragment.get('s'),
        versions:{assets:'dev',client:'dev',sim:'dev'},io:gateIoOf({hash:u.hash,search:u.search,replace:()=>{throw Error('unexpected version mismatch')}})});
      window.channels=new Set();
      window.link.onFrame((peer,channel,frame)=>{if(frame[0]===42)window.channels.add(channel)});
      return true;
    })()`;
    await Promise.all(browsers.map((browser) => browser.evaluate(connect)));
    const kind = await host.evaluate('window.transportKind');
    assert.equal(await guest.evaluate('window.transportKind'), kind);
    console.info('Negotiated transport', kind);
    await Promise.all(
      browsers.map((browser) =>
        waitFor(browser, 'window.link.peers().length===1', 'version-gated peer')
      )
    );
    await Promise.all(
      browsers.map((browser) =>
        browser.evaluate(
          "['reliable','unreliable'].every(c=>'ok' in window.link.send(window.link.peers()[0],c,new Uint8Array([42])))"
        )
      )
    );
    await Promise.all(
      browsers.map((browser) =>
        waitFor(
          browser,
          'window.channels.size===2',
          'encrypted frames in both directions'
        )
      )
    );
    await Promise.all(
      browsers.map((browser) =>
        browser.evaluate('window.link.close().then(()=>true)')
      )
    );
    console.info(
      'Encrypted reliable and unreliable frames reached both independent browsers'
    );
    if (!process.argv.includes('--transport-only')) {
      await Promise.all(
        browsers.map((browser) =>
          browser.evaluate(
            "(()=>{const u=new URL(window.launch);u.searchParams.set('debug','');setTimeout(()=>location.assign(u.href),100);return true})()"
          )
        )
      );
      await Promise.all(
        browsers.map((browser) =>
          waitFor(
            browser,
            "window.botzin?.net?.status()==='playing' && window.botzin.net.stats().confirmedTick > 3",
            'confirmed rollback ticks'
          )
        )
      );
      const slots = await Promise.all(
        browsers.map((browser) =>
          browser.evaluate('window.botzin.net.info().client')
        )
      );
      assert.deepEqual(slots, [0, 1]);
    }
    await Promise.all(
      browsers.map(async (browser) => {
        await browser.run(['open', base]);
        await browser.evaluate(init);
        assert.equal(
          await browser.evaluate('window.room.rematch().then(r=>r.id)'),
          id
        );
      })
    );
    const returned = await guest.evaluate(
      'window.room.poll().then(r=>r.phase==="room" && r.players.length===2 && r.players.every(p=>!p.ready))'
    );
    assert.equal(returned, true);
    await Promise.all(
      browsers.map((browser) =>
        browser.evaluate('window.room.ready(true).then(()=>true)')
      )
    );
    const readRound =
      "r=>new URLSearchParams(new URL(r.matchUrl).hash.slice(1)).get('r')";
    const nextRound = await host.evaluate(
      'window.room.start().then(' + readRound + ')'
    );
    assert.ok(nextRound);
    assert.notEqual(nextRound, firstRound);
    assert.equal(
      await guest.evaluate('window.room.poll().then(' + readRound + ')'),
      nextRound
    );
    await Promise.all(
      browsers.map((browser) =>
        browser.evaluate('window.room.rematch().then(()=>true)')
      )
    );
    console.info(
      'PASS independent directory admission, versioned encrypted match transport and same-room return'
    );
  } catch (error) {
    for (const browser of browsers) {
      console.error(
        await browser
          .evaluate(
            'JSON.stringify({status:window.botzin?.net?.status?.(),body:document.body.innerText.slice(-900),stats:window.botzin?.net?.stats?.()})'
          )
          .catch(() => null)
      );
      console.error(
        (await browser.run(['errors']))
          .replace(/#[^ ]+/gu, '#redacted')
          .slice(-2500)
      );
    }
    throw error;
  } finally {
    await Promise.allSettled(browsers.map((browser) => browser.run(['close'])));
  }
};
await run(process.argv[2] ?? 'http://127.0.0.1:4321');
