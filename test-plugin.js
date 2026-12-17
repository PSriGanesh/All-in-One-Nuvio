/**
 * Test script for Nuvio & Euthopiar Provider Plugins
 * Verifies Castle VIP, NetMirror (Net77), Bingr, MovieBox, AniFam, RiveStream & Streamrip Scrapers
 */
try {
  var dns = require('dns');
  if (dns && dns.setDefaultResultOrder) dns.setDefaultResultOrder('ipv4first');
  var net = require('net');
  if (net && net.setDefaultAutoSelectFamilyAttemptTimeout) net.setDefaultAutoSelectFamilyAttemptTimeout(4000);
  var undici = require("undici");
  undici.setGlobalDispatcher(new undici.Agent({ connect: { lookup: (hostname, opts, cb) => dns.lookup(hostname, { family: 4 }, (err, address) => cb(err, [{ address, family: 4 }])) } }));
} catch (e) {}

const castle = require('./providers/castle.js');
const net77 = require('./providers/net77.js');
const bingr = require('./providers/bingr.js');
const moviebox = require('./providers/moviebox.js');
const anifam = require('./providers/anifam.js');
const rivestream = require('./providers/rivestream.js');
const streamrip = require('./providers/streamrip.js');
const vidbox = require('./providers/vidbox.js');
const histream = require('./providers/histream.js');

async function testAll() {
  console.log('====================================================');
  console.log('🚀 TESTING ALL 9 PROVIDERS (CASTLE, NET77, BINGR, MOVIEBOX, ANIFAM, RIVESTREAM, STREAMRIP, VIDBOX, HISTREAM)');
  console.log('====================================================\n');

  // 1. Castle VIP
  console.log('🧪 [1/4] Testing Castle Provider (Interstellar - 157336):');
  try {
    const castleStreams = await castle.getStreams('157336', 'movie');
    console.log(`✅ Castle returned ${castleStreams ? castleStreams.length : 0} streams:`);
    if (castleStreams && castleStreams.length > 0) {
      castleStreams.slice(0, 3).forEach((s, i) => console.log(`   [${i + 1}] ${s.name} (${s.quality}) - ${s.size}`));
    }
  } catch (e) {
    console.error('❌ Castle error:', e.message);
  }

  // 2. NetMirror (Net77)
  console.log('\n🧪 [2/4] Testing NetMirror Net77 Provider (Interstellar - 157336):');
  try {
    const n77Streams = await net77.getStreams('157336', 'movie', 1, 1);
    console.log(`✅ Net77 returned ${n77Streams ? n77Streams.length : 0} streams:`);
    if (n77Streams && n77Streams.length > 0) {
      n77Streams.slice(0, 3).forEach((s, i) => console.log(`   [${i + 1}] ${s.name} (${s.quality}) - ${s.url}`));
    }
  } catch (e) {
    console.error('❌ Net77 error:', e.message);
  }

  // 3. Bingr Multi-Source
  console.log('\n🧪 [3/4] Testing Bingr Provider (Interstellar - 157336):');
  try {
    const bStreams = await bingr.getStreams('157336', 'movie', 1, 1);
    console.log(`✅ Bingr returned ${bStreams ? bStreams.length : 0} streams:`);
    if (bStreams && bStreams.length > 0) {
      bStreams.slice(0, 3).forEach((s, i) => console.log(`   [${i + 1}] ${s.name} (${s.quality}) - ${s.url}`));
    }
  } catch (e) {
    console.error('❌ Bingr error:', e.message);
  }

  // 4. MovieBox
  console.log('\n🧪 [4/4] Testing MovieBox Provider (Interstellar - 157336):');
  try {
    const mbStreams = await moviebox.getStreams('157336', 'movie');
    console.log(`✅ MovieBox returned ${mbStreams ? mbStreams.length : 0} streams:`);
    if (mbStreams && mbStreams.length > 0) {
      mbStreams.slice(0, 3).forEach((s, i) => console.log(`   [${i + 1}] ${s.name} (${s.quality}) - ${s.url.substring(0, 80)}`));
    }
  } catch (e) {
    console.error('❌ MovieBox error:', e.message);
  }

  // 4b. RiveStream & Streamrip (Interstellar - 157336)
  console.log('\n🧪 [5/6] Testing RiveStream Provider (Interstellar - 157336):');
  try {
    const rvStreams = await rivestream.getStreams('157336', 'movie');
    console.log(`✅ RiveStream returned ${rvStreams ? rvStreams.length : 0} streams (subs=${rvStreams?.[0]?.subtitles?.length || 0}):`);
    if (rvStreams && rvStreams.length > 0) {
      rvStreams.slice(0, 3).forEach((s, i) => console.log(`   [${i + 1}] ${s.name} (${s.type}) - ${s.url.substring(0, 80)}`));
    }
  } catch (e) {
    console.error('❌ RiveStream error:', e.message);
  }

  console.log('\n🧪 [6/7] Testing Streamrip Provider (Interstellar - 157336):');
  try {
    const srStreams = await streamrip.getStreams('157336', 'movie');
    console.log(`✅ Streamrip returned ${srStreams ? srStreams.length : 0} streams:`);
    if (srStreams && srStreams.length > 0) {
      srStreams.slice(0, 3).forEach((s, i) => console.log(`   [${i + 1}] ${s.name} (${s.type}) - ${s.url.substring(0, 80)}`));
    }
  } catch (e) {
    console.error('❌ Streamrip error:', e.message);
  }

  console.log('\n🧪 [7/7] Testing Vidbox Provider (Interstellar - 157336):');
  try {
    const vbStreams = await vidbox.getStreams('157336', 'movie');
    console.log(`✅ Vidbox returned ${vbStreams ? vbStreams.length : 0} streams (subs=${vbStreams?.[0]?.subtitles?.length || 0}):`);
    if (vbStreams && vbStreams.length > 0) {
      vbStreams.slice(0, 3).forEach((s, i) => console.log(`   [${i + 1}] ${s.name} (${s.type}) - ${s.url.substring(0, 80)}`));
    }
  } catch (e) {
    console.error('❌ Vidbox error:', e.message);
  }

  console.log('\n🧪 [8/8] Testing HiStream Provider (Interstellar - 157336):');
  try {
    const hsStreams = await histream.getStreams('157336', 'movie');
    console.log(`✅ HiStream returned ${hsStreams ? hsStreams.length : 0} streams (subs=${hsStreams?.[0]?.subtitles?.length || 0}):`);
    if (hsStreams && hsStreams.length > 0) {
      hsStreams.slice(0, 3).forEach((s, i) => console.log(`   [${i + 1}] ${s.name} (${s.type}) - ${s.url.substring(0, 80)}`));
    }
  } catch (e) {
    console.error('❌ HiStream error:', e.message);
  }

  // 5. TV Series test (From S01E01)
  console.log('\n🧪 [TV Series Test] Testing From S01E01 (tt9813792 / 124364):');
  try {
    const cFrom = await castle.getStreams('124364', 'tv', 1, 1);
    console.log(`✅ Castle returned ${cFrom ? cFrom.length : 0} streams for From S01E01`);
    const nFrom = await net77.getStreams('124364', 'tv', 1, 1);
    console.log(`✅ Net77 returned ${nFrom ? nFrom.length : 0} streams for From S01E01`);
    const bFrom = await bingr.getStreams('124364', 'tv', 1, 1);
    console.log(`✅ Bingr returned ${bFrom ? bFrom.length : 0} streams for From S01E01`);
    const mbFrom = await moviebox.getStreams('124364', 'tv', 1, 1);
    console.log(`✅ MovieBox returned ${mbFrom ? mbFrom.length : 0} streams for From S01E01`);
    const rvFrom = await rivestream.getStreams('124364', 'tv', 1, 1);
    console.log(`✅ RiveStream returned ${rvFrom ? rvFrom.length : 0} streams for From S01E01`);
    const srFrom = await streamrip.getStreams('124364', 'tv', 1, 1);
    console.log(`✅ Streamrip returned ${srFrom ? srFrom.length : 0} streams for From S01E01`);
    const vbFrom = await vidbox.getStreams('124364', 'tv', 1, 1);
    console.log(`✅ Vidbox returned ${vbFrom ? vbFrom.length : 0} streams for From S01E01`);
    const hsFrom = await histream.getStreams('124364', 'tv', 1, 1);
    console.log(`✅ HiStream returned ${hsFrom ? hsFrom.length : 0} streams for From S01E01`);
    const hsBiggBoss = await histream.getStreams('11436', 'tv', 20, 1);
    console.log(`✅ HiStream returned ${hsBiggBoss ? hsBiggBoss.length : 0} streams for Bigg Boss S20E01`);
    const rvUser = await rivestream.getStreams('73223', 'tv', 2, 10);
    console.log(`✅ RiveStream returned ${rvUser ? rvUser.length : 0} streams for TMDB 73223 S02E10`);
    const srUser = await streamrip.getStreams('73223', 'tv', 2, 10);
    console.log(`✅ Streamrip returned ${srUser ? srUser.length : 0} streams for TMDB 73223 S02E10`);
  } catch (e) {
    console.error('❌ TV Series test error:', e.message);
  }

  // 6. One Piece Anime vs Live-Action Verification
  console.log('\n🧪 [Anime vs Live Action Test] Testing One Piece Anime S01E01 (TMDB 37854):');
  try {
    const cAnime = await castle.getStreams('37854', 'tv', 1, 1);
    console.log(`✅ Castle Anime returned ${cAnime ? cAnime.length : 0} streams`);
    if (cAnime && cAnime.length > 0) {
      console.log(`   Sample: ${cAnime[0].name} (${cAnime[0].quality}) - ${cAnime[0].size}`);
    }
    const bAnime = await bingr.getStreams('37854', 'tv', 1, 1);
    console.log(`✅ Bingr Anime returned ${bAnime ? bAnime.length : 0} streams`);
    if (bAnime && bAnime.length > 0) {
      console.log(`   Sample: ${bAnime[0].name} (${bAnime[0].quality}) - ${bAnime[0].url.substring(0, 80)}`);
    }
    const mbAnime = await moviebox.getStreams('37854', 'tv', 1, 1);
    console.log(`✅ MovieBox Anime returned ${mbAnime ? mbAnime.length : 0} streams`);
    if (mbAnime && mbAnime.length > 0) {
      console.log(`   Sample: ${mbAnime[0].name} (${mbAnime[0].quality}) - ${mbAnime[0].url.substring(0, 80)}`);
    }
    const mbAnimeS23 = await moviebox.getStreams('37854', 'tv', 23, 25);
    console.log(`✅ MovieBox Anime S23E25 returned ${mbAnimeS23 ? mbAnimeS23.length : 0} streams`);
    if (mbAnimeS23 && mbAnimeS23.length > 0) {
      console.log(`   Sample: ${mbAnimeS23[0].name} (${mbAnimeS23[0].quality}) - ${mbAnimeS23[0].url.substring(0, 80)}`);
    }
    const afAnime = await anifam.getStreams('37854', 'tv', 1, 1);
    console.log(`✅ AniFam Anime S01E01 returned ${afAnime ? afAnime.length : 0} streams`);
    if (afAnime && afAnime.length > 0) {
      console.log(`   Sample: ${afAnime[0].name} (${afAnime[0].quality}) - ${afAnime[0].url.substring(0, 80)}`);
    }
    const afAnimeS23 = await anifam.getStreams('37854', 'tv', 23, 25);
    console.log(`✅ AniFam Anime S23E25 returned ${afAnimeS23 ? afAnimeS23.length : 0} streams`);
    if (afAnimeS23 && afAnimeS23.length > 0) {
      console.log(`   Sample: ${afAnimeS23[0].name} (${afAnimeS23[0].quality}) - ${afAnimeS23[0].url.substring(0, 80)}`);
    }
    const rvAnime = await rivestream.getStreams('37854', 'tv', 1, 1);
    console.log(`✅ RiveStream Anime S01E01 returned ${rvAnime ? rvAnime.length : 0} streams`);
    if (rvAnime && rvAnime.length > 0) {
      console.log(`   Sample: ${rvAnime[0].name} (${rvAnime[0].quality}) - ${rvAnime[0].url.substring(0, 80)}`);
    }
    const srAnime = await streamrip.getStreams('37854', 'tv', 1, 1);
    console.log(`✅ Streamrip Anime S01E01 returned ${srAnime ? srAnime.length : 0} streams`);
    if (srAnime && srAnime.length > 0) {
      console.log(`   Sample: ${srAnime[0].name} (${srAnime[0].quality}) - ${srAnime[0].url.substring(0, 80)}`);
    }
    const vbAnime = await vidbox.getStreams('37854', 'tv', 1, 1);
    console.log(`✅ Vidbox Anime S01E01 returned ${vbAnime ? vbAnime.length : 0} streams`);
    if (vbAnime && vbAnime.length > 0) {
      console.log(`   Sample: ${vbAnime[0].name} (${vbAnime[0].quality}) - ${vbAnime[0].url.substring(0, 80)}`);
    }
    const hsAnime = await histream.getStreams('37854', 'tv', 1, 1);
    console.log(`✅ HiStream Anime S01E01 returned ${hsAnime ? hsAnime.length : 0} streams`);
    if (hsAnime && hsAnime.length > 0) {
      hsAnime.slice(0, 2).forEach((s, i) => console.log(`   [${i + 1}] ${s.name} (${s.quality}) - ${s.url.substring(0, 80)}`));
    }
  } catch (e) {
    console.error('❌ Anime test error:', e.message);
  }

  console.log('\n🧪 [Anime vs Live Action Test] Testing One Piece Live Action S01E01 (TMDB 111110):');
  try {
    const cLive = await castle.getStreams('111110', 'tv', 1, 1);
    console.log(`✅ Castle Live Action returned ${cLive ? cLive.length : 0} streams`);
    if (cLive && cLive.length > 0) {
      console.log(`   Sample: ${cLive[0].name} (${cLive[0].quality}) - ${cLive[0].size}`);
    }
    const nLive = await net77.getStreams('111110', 'tv', 1, 1);
    console.log(`✅ Net77 Live Action returned ${nLive ? nLive.length : 0} streams`);
    if (nLive && nLive.length > 0) {
      console.log(`   Sample: ${nLive[0].name} (${nLive[0].quality}) - ${nLive[0].url.substring(0, 80)}`);
    }
    const mbLive = await moviebox.getStreams('111110', 'tv', 1, 1);
    console.log(`✅ MovieBox Live Action returned ${mbLive ? mbLive.length : 0} streams`);
    if (mbLive && mbLive.length > 0) {
      console.log(`   Sample: ${mbLive[0].name} (${mbLive[0].quality}) - ${mbLive[0].url.substring(0, 80)}`);
    }
    const afLive = await anifam.getStreams('111110', 'tv', 1, 1);
    console.log(`✅ AniFam Live Action skipped cleanly (returned ${afLive ? afLive.length : 0} streams)`);
  } catch (e) {
    console.error('❌ Live Action test error:', e.message);
  }

  console.log('\n====================================================');
  console.log('🏁 All Tests Finished!');
  console.log('====================================================');
}

testAll().catch(console.error);
