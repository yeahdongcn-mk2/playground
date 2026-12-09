#!/usr/bin/env node
/**
 * Product-tree provenance for the #905 Before / After evidence.
 *
 * The fixed capture container mounts this worktree at `/work`, but a linked
 * worktree's `.git` file points at the common gitdir outside that mount, so
 * `git rev-parse HEAD` is not usable while the screenshots are taken. Passing
 * `--after-commit` alone would therefore only be a label: a different checkout,
 * or uncommitted product edits, could be built and still be recorded as that
 * commit.
 *
 * This module pins one sha256 over the files that decide the built `#/records`
 * page (see `PRODUCT_TREE_ROOTS` plus any `.env*` file Vite would read) and the
 * per-file sha256 manifest those bytes hash to. `capture.mjs` can refuse to
 * build a tree whose digest differs from the pinned value, and it can require
 * `--after-commit` to equal the pinned product commit, so the recorded commit
 * label cannot drift from the built product sources. Test files are excluded
 * because Vite never bundles them and evidence commits themselves edit
 * `src/**` test sources.
 *
 * The manifest is `git archive 1607a6b7359be575ca92d3f74ac52138bd096bbe`
 * filtered to the same roots as `evidence/plan-814/provenance.mjs`. It is
 * committed here as data so the check itself never depends on git history.
 * Re-check the pinned tree with:
 *
 *   node evidence/plan-905/provenance.mjs <archive-root>
 *
 * prints `{ "root": ..., "productTreeSha256": ..., "fileCount": ... }` and
 * exits non-zero when the tree drifts from the pinned manifest.
 */
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Build inputs whose bytes decide the preview the screenshots capture. */
export const PRODUCT_TREE_ROOTS = Object.freeze([
  'index.html',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'vite.config.ts',
  'public',
  'src',
]);

/** Unit / e2e test sources are not bundled by `vite build`. */
const EXCLUDED_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

/** OS / editor droppings that never enter the Vite build. */
const IGNORED_FILE_NAMES = new Set(['.DS_Store', 'Thumbs.db']);

/** Vite reads `.env`, `.env.local`, `.env.<mode>` … from the project root. */
const ENV_FILE = /^\.env(?:\.|$)/;

/** Product commit the After screenshots serve (`git archive 1607a6b7`). */
export const AFTER_PRODUCT_COMMIT =
  '1607a6b7359be575ca92d3f74ac52138bd096bbe';

/**
 * Per-file sha256 of the pinned product tree, keyed by POSIX path.
 *
 * Generated from `git archive 1607a6b7` with the roots and exclusions above.
 * Re-capturing against another product tree means updating this manifest, the
 * aggregate digest and the commit label together.
 */
export const AFTER_PRODUCT_TREE_FILES = Object.freeze({
  'index.html': '6f65d079898e6aee1088bbf8483bca381679c26e52d369851bfe07fe8f0ae3cb',
  'package-lock.json': '7dcd978dfb30f7f3ce503122a3216fba4d4e20f4742123266849759ca8df1a0d',
  'package.json': 'e800d8a0cf7dbae019d60ca835b92594be23bc2d6bc37c3773bdc6ae35ce73e6',
  'public/favicon.svg': '960ef9049a1a2380d28ddf6e5ce4948ae246af888c7d8638e88cad80322ca99f',
  'public/games/blank/orb.svg': 'f23a33952e9b71948ceee55d2331236d5ba652d3005ad2f6738084839ff19c5e',
  'public/icons/icon-192.png': '24cfa879d9a5a8b78a2917f0165b3e9d9c667b38f39071e3be6a7e8c0fa95231',
  'public/icons/icon-512-maskable.png': '4e16c3a7b6896f1ead5b2e4017c3f2b8cbcfa293b1625ced1946c12ef95f19d7',
  'public/icons/icon-512.png': '4e16c3a7b6896f1ead5b2e4017c3f2b8cbcfa293b1625ced1946c12ef95f19d7',
  'public/manifest.webmanifest': 'fb64bb69c8521efbf91e91a1b78758276c74cd5a8bf5d88acda243c4e6d53cdd',
  'src/app/app.ts': 'c26573cdb4c119cbd8aa61773e75e211d059d375d69d9714e7d1131161fb34f7',
  'src/app/daily-page.css': 'b6cfdedc95ea07d680580ff70034b3e8e386fcb0385ffc7b6e457dad45669b61',
  'src/app/daily-page.ts': 'e465673ea69a1f8b8e739ff8af7826fa3eaa35dbdb3d24fce0b2d96f6b301fa3',
  'src/app/hub.ts': 'aeed06d6b4a34232f0f2007a64ff545f40c30b8c872abc2c6a6af6cf3b93bac4',
  'src/app/online-route.ts': '0b2828cd09f5526882de6875d719d2658e63b9e0b10a402e23c4b71bcd169efa',
  'src/app/play-history.ts': '3a217ad9e99b09ec85b190179b89fbdf37b28e9a903c94c8572b404d8dfd41b2',
  'src/app/pwa.ts': '374b4d287c5a0f0b8756d201a168873cbe542fc57d1a9e26abb3555af2c69445',
  'src/app/records-page.css': '13b296eb047fe4a985c75ee1feb4f94e60f39a494049551d51d69c38c71722ed',
  'src/app/records-page.ts': '62c7ec7f22db6c2a8bafcfac884ef137483767c46afdcec36272e13209093285',
  'src/app/report-page.ts': '684a045d2286129a4aaf609a343874ab66448f75cd37c6307100752ebf2fbd64',
  'src/app/router.ts': '67c280fc37af59eae3fa62aa717db685234345741d39392237e08b39e08bd5e1',
  'src/app/save-export-messages.ts': '54889d16d3009c5639f1100d52f95d69c8a5889d6eef3bccc4cf7963575b1a53',
  'src/app/save-export.ts': '38124d6a5d21cd3853c2fb6a550ac5f6c1f65030b33830e6b7b8c89c79fb1267',
  'src/app/save-import.ts': '4395f204de932b58e7fe94f36e2400d405d48972480a50f1955600d8faedf9e3',
  'src/core/audio.ts': '1817fc7745c709c637c996cf8d3463604ca36a8ee867fbb395d29c61d11868d9',
  'src/core/dom.ts': '10c1d214e75992e95247f7004e8d8463be3e420a0140407d5b2bf913eb49f342',
  'src/core/game.ts': '6c57f8390c9df1699444d99e3af0234c6df44af7d1797534ecec79f7a878d611',
  'src/core/input.ts': '3d6f1a3018c93025d22315d892cbc16fad4aa5914449ae71585e45a03a6ec340',
  'src/core/storage.ts': '03122217ef4655b3634a65e2ee1216f60576baf36c192b2478002f159239d058',
  'src/engine/phaser2d.ts': 'fe9280bcb8eb2807ccaba41f17b6447b7c2e4a8fa3d5fe0b7581e1094dfe05c1',
  'src/games/2048/2048.css': '3ac02107b2c561645aa48a9f5ae751bec99036633fefb161875fa97a2b7eee80',
  'src/games/2048/debug.ts': '24288fc280a6aebfb465a4dd8bcbe935020bf3556177f1cb72137187d77177ce',
  'src/games/2048/engine.ts': '727be06b9f3bd11aba15975a7577a3af83e3d40e000b8c29c0c84d48dc9e0811',
  'src/games/2048/index.ts': 'fe258ec44902d9f5847fd6786e5ccd828abe54d3c578693254102df7ca7b682e',
  'src/games/2048/palette.ts': 'ad3e06c5993d8894db2db2fa5571cceade30ff09ef09eb3115521cb91df7256e',
  'src/games/2048/report.ts': 'c6caa8d7137868af57e4d6737f20e8392f05dfdb688bd56cf7f19973e3a97dd7',
  'src/games/2048/scene.ts': '46447d8fe6fa59c8b765592ded8982a75753cb323842b56546bd63d9ca29ff2d',
  'src/games/2048/view.ts': '5a4c0a9872c9fe50883d7c9aa50b69c709e8571d52370de8f9de98e582b92a4e',
  'src/games/blank/index.ts': 'e0ce86963765f4509245e0b19aeef5a4994bdc4d02df5522d189eb8f9b475668',
  'src/games/blank/scene.ts': 'e2836e25b909b92ea42343b5be3ddf64dc1b2790efdfec8837caad2d00ea29f6',
  'src/games/blank/view.ts': 'a71c1562511b11281d8877a0944122a550175b2e1cbc04066b9163addd8d7456',
  'src/games/breakout/breakout.css': 'afaf05f9c0fc5fd33596812a55db837284507d2523ad441ba24d87a305faf515',
  'src/games/breakout/engine.ts': '96a8ab2935174740b37f4e63aca5c2c735297357fbfcb8575c25dec5d2810f84',
  'src/games/breakout/fixed-steps.ts': 'cd71eeff2b5ab497d0c0c097209bb495666eb67cb73f7794a3c2fba361db440d',
  'src/games/breakout/geometry.ts': '87d1ba6ddb9da2fb8b4db5dabd69a4973c51182b0dad09462f9f2224d19cca4c',
  'src/games/breakout/index.ts': '5112b286a731becacc61b6eba5d02867eb48954f5ab25e3485616c8de5e10bb0',
  'src/games/breakout/palette.ts': 'b4d0477686376f2a44c329a6b347aefed4c3758e638ec41bcd282200066a1686',
  'src/games/breakout/report.ts': 'a6659a3846ad12d2808ab1622223d402c45008bf2ee392f857d6d3641d54f4d2',
  'src/games/breakout/scene.ts': '53086b40cb85eb9e108303475421b22bdd8be7019a4ac4c516a8f02813ab10c0',
  'src/games/breakout/view.ts': '303fd307af80ec1514187357fc5dd594b963ac668aedbc9b44ebf6920b51e200',
  'src/games/challenge-settlement.css': 'b6de18121e837c59757b13a241024d387fc932098d81ea59fcd3952caff32c56',
  'src/games/challenge-settlement.ts': '9e8ba39eefcba6d99faf722557864ee4099a2a1bc5e44cc634668ee5639fa8a3',
  'src/games/challenge-start.ts': '103afc645a2d0de3dcdcde14c597dee953eba8bf894313761ebe3cfb5926cbf0',
  'src/games/clipboard-copy.ts': 'b733a244c767130a4bcd47edd2b1c3f83c2bad4b1f50633d832129f20d6e2568',
  'src/games/daily-start.ts': '1b6ca74a3182e98017f44fc1f2665cc13389d126c3e52538e49d37e814fe9757',
  'src/games/minesweeper/debug.ts': 'c769097d5855f4d298a296c4f9592748a40bb02ab8794d428896c522e34f3f18',
  'src/games/minesweeper/difficulty.ts': 'f0f191d2be677633835f423ada1b0c5b299ccdd69a363c30f49e923d2248e8c4',
  'src/games/minesweeper/engine.ts': '1f33d94ace21ccb5bd9436b1334966efd6d376944fe3d78b7038529941bac600',
  'src/games/minesweeper/index.ts': '74d6cb564bc411c5fbe112f3a5ae320413d15293ad4faf27846df3bae195598e',
  'src/games/minesweeper/minesweeper.css': '1f43889cd5843c2efc7c454ff89a4ef4ba22abc9aafe3976ed4e3d0ddcb9222d',
  'src/games/minesweeper/online/adapter.ts': '18bc992ad8a9f558abd71c3997a8d8a51ad293e64d67bbc61fb7b7ba67516cf2',
  'src/games/minesweeper/online/client/board.css': '8efd59fbb0ea5ae6edd2e29b0d6ec5be6060392f2a83de7daf57cc4ea25a85ec',
  'src/games/minesweeper/online/client/board.ts': 'cede827bb2dce988dd2bab76b9e0b1c0b89fc0bc01508ffe9dafd83198bda707',
  'src/games/minesweeper/online/client/contracts.ts': 'd6ff0dd6b42c1035e8a36e264b5fcc7353f214085087b7ce8514810fd294211f',
  'src/games/minesweeper/online/client/online-room.ts': '9065c506df9755f2ae1b882facd7a524a86c369de29b7d8b455299e21baec91a',
  'src/games/minesweeper/online/client/room-view.css': '53d99037c09ccfefd6e62ee9233d9bf1975f8a3ca51d8a38d8abcf0650ff8be4',
  'src/games/minesweeper/online/client/room-view.ts': '14566e66205e67c533b12ef21ce253e9bc12a423aff31db862ff183a24df4f13',
  'src/games/minesweeper/online/client/series.ts': '2bf92268c8707e777052ef9cd204b3d058f0fb20cbb78e87ee2ea24d23572f2d',
  'src/games/minesweeper/online/client/store.ts': '360e8cc8c3d8ebe25d2457b436dcff19ffa8a4d3d50e3d542b2e6e0a78b70264',
  'src/games/minesweeper/online/client/transport.ts': '992a32a9501ca39fe043390e65d424a19783e2043b1c21a25ce2fa3297848dea',
  'src/games/minesweeper/online/index.ts': '5738b54269cf3ff71eed48155382b25a236b8e0f0f7189481befc1b57193cf3a',
  'src/games/minesweeper/online/protocol.ts': '1e7ff8ee8f65b8dd511dd9690a21410fa52203b468a86427101ea71e86fbfda3',
  'src/games/minesweeper/online/types.ts': 'ec6d543a2e9fa981de0c088750189285e8902c80bbe2ac35bb782530d9497646',
  'src/games/minesweeper/report.ts': '7bf3ebde1fee7662057918ceb11152d128c44607e71951e622f2d7b7a26387d6',
  'src/games/minesweeper/scores.ts': '7d3a5c9ce59e6a5b1aadf1be638299ab5861609d7814f9bbbf2bf8ecb44b2cda',
  'src/games/minesweeper/view.ts': '349ff0e4a3135edf37621aaccafe3527fde0986839c2d727edbe81c549ae903b',
  'src/games/registry.ts': '62a60d3a8b41b55ac73b38b695d35107a264a92977aee60435d0cc3ab1493511',
  'src/games/report-link-action.css': '0cb9d2a61b68be5955ca708bc1f619cd6ffeed716ac63ce616538f5817caf126',
  'src/games/report-link-action.ts': 'd89187fb6e1fd7c6cd5024494d62a4689d0a526a82bab9f49e75f99916763fc5',
  'src/games/report-record.ts': 'd763b1253a3aff346500a3143ee88632dd019c145ad3ff40c7746afd09636395',
  'src/games/report-save-action.css': 'b0f6dbc4072999517c65c1dcb5666586b364a050a5b06846d612f09cff280b28',
  'src/games/report-save-action.ts': '573c5c1bd6f5f72d9ef9fe10ed30c70e94b1eb29f04da66ef58489588deb17b7',
  'src/games/report-summary.ts': '08dd972272b4a51e538c82b7cf9550aab732ce3351383181ad191d1f1a255ed4',
  'src/games/snake/debug.ts': '3f167d44d3db68354f294d3c24ee57734aabef8b036908697d0d7f7e07d7a2da',
  'src/games/snake/engine.ts': 'c57a7fed601d88fa8379a396396494bf03b08978a5d9b6d19d00ad7e70e4348f',
  'src/games/snake/fixed-ticks.ts': '3bd831745355693ad49355514b52eeb0ece765e14e7459923e2c3a838d100abe',
  'src/games/snake/index.ts': '17a8c384bd37c855442a2b8eae7be267f5579f8ff8a21116c9bacb5444287cf7',
  'src/games/snake/report.ts': 'd4447cc925d60c3d6cad3266153b234647a57a142765e2d1e5122ce3d4204f2c',
  'src/games/snake/scene.ts': '0c9f078b2ccf95152d608eadd70d442b6dbb8dd7e8d877987cf45bbdb940356a',
  'src/games/snake/snake-view.ts': '37de0f2dca553ce26f8430b4ec2e5ed6e5a589cdd95a7664c3593e200cad0bfd',
  'src/games/snake/snake.css': '31e3d500b7d93cf1a822957573ac10b127e36ed3fdc11c46eece94699a4ccefe',
  'src/games/tetris/engine.ts': '6c9ee4cdb426db72c8f59e360836840969ef7086923685a68d6e767d0d943e2a',
  'src/games/tetris/index.ts': '6dbe0f0825b9ea74d9580ee34b446f3edd3a26a51ba47deef241c064b7bc56a2',
  'src/games/tetris/palette.ts': 'd4819278026a618b54887667ee6604c6ed5a1e1da8fdd5482a30ec568ee9bfd5',
  'src/games/tetris/report.ts': 'b666df70a1c74f37140ec3b096c428fefac1f48815f80e53ce1780549293cb9a',
  'src/games/tetris/scene.ts': 'a0a7c794d2dc8f59b9931ce30cebd2cc074e689cc37bb5bb83fbfd11ecf95e4c',
  'src/games/tetris/tetris-view.ts': '29c69cc79857fdab6aa248d5b27145edfc234e77991ffbbd21d875fc26078ccf',
  'src/games/tetris/tetris.css': '9eef3bfdd5552e51078ea9d50a4d2679469a82d2d9db887a9778f117f39f9191',
  'src/games/view-runtime.ts': 'a60bc8d0245746a48da903e4c9895be1b76e48d90cff09068aaacf0daf1aa580',
  'src/games/zhen-sha/boss-chart-adapter.ts': '253a3b32b49020948155238b620f04e1e8225d6afca79fbe67bc6c1ecf37b37a',
  'src/games/zhen-sha/boss-chart.ts': 'be04c68f2de3a7c08586321c995ed0bcb7feb739bfbafe7dbb8f30a6b5dc698e',
  'src/games/zhen-sha/bosses.ts': '44588efa02ba979064e93a08a81544306fdf58fd96e93b64da7aa0f0fa673fe5',
  'src/games/zhen-sha/debug.ts': 'ca4e17a373a1a5e7812048b08d93985b3b41b9a91315e5d4d239ab41128b74ff',
  'src/games/zhen-sha/engine.ts': '10c217d8f48633880cc88bc33d23bd8dffb8b70493c93c31656272d55680ff39',
  'src/games/zhen-sha/index.ts': 'de5a897207996da2a316e8a1d1e09e27d8fc03d8a4b7cde2da8f4512cdcff057',
  'src/games/zhen-sha/modal-focus.ts': '395363f096aa844d36da138fd4511f66fa64c5baa57cc0f3031b899345b76260',
  'src/games/zhen-sha/report-card-adapter.ts': '7f2476d289de86ba21c7ca67f5ab984b067319796d6f58a947c9b9d3d15bf275',
  'src/games/zhen-sha/report.ts': '4a5ec57a7ad6d4563c400126876e2219024f7030a531cb97ba0864b79356d3e4',
  'src/games/zhen-sha/settlement.ts': '1a638c6d7331c2e6f9b8834aa4a7f13869d22316cd4949335fabbc6322d97301',
  'src/games/zhen-sha/tutorial.ts': '0655d5cd1e00aa12c96b87162d9c11e75a0dbece84135960edfe638eda6d3614',
  'src/games/zhen-sha/zhen-sha-view.ts': '0eea1c54c25b8f438bea3f4f3e9f5aa575e8793bf50f04318347b8aa42b03739',
  'src/games/zhen-sha/zhen-sha.css': 'a475409595f5ffe84eab438230e28f5175416ed2b903fc22cb7da88a78a70c08',
  'src/main.ts': 'f7397d429c2332f746d88404737a95a6b3cccf0c0bf022d3c6b89349784d828f',
  'src/share/challenge-compare-view.css': 'bd058a359d83492aa3000466e56a201b1b6d2e84f93bc9d760e9b7882b9ff13f',
  'src/share/challenge-compare-view.ts': 'c7b9cbfc088cd566ad9aab285468b6b89defc52354d287fe4c22e206ca2a49b6',
  'src/share/challenge-compare.ts': '86a23ab11b8c70bf41a4c4661c85760db913c338721a0da3728683ef9ad471c7',
  'src/share/challenge-contract.ts': 'f946e6de4bce6328067b07aab31fd808ff943e20f5da63b63926599787a40bf7',
  'src/share/challenge-link.ts': '93be4d7492e3fbcb683eb7c045f3fe6b687c90156f905cacce6b27186c1666f4',
  'src/share/daily-record.ts': '1d5d6b27869f1c4552121cbfb38acd7a3bbf70b8569f27ef0429ff9e5d78114e',
  'src/share/daily.ts': '64e5f199fa67584ad6151fa4eeb35f07fa456db78f9f9159e55da33d81717f20',
  'src/share/download-blob.ts': '3de1a1289fe96ee5d195bb48a43dda5067205829d0b8080fd9ec5f511a79e91d',
  'src/share/report-card-renderer.ts': 'd4a6f4e90128bb9e5d4c84e65b2a3b231a812a35d6c40026006be4747811cb31',
  'src/share/report-card.ts': 'c366838d819a9c247380c25956a9ddd6a46eb22e7353b2179cc4618df0d221a0',
  'src/share/report-history.ts': '57f982404f03987769ec07488dcf3c0956e40aaaf7c7821c24d1675d91538953',
  'src/share/report-link.ts': 'aa1db4f80a8a615ee36220f1f37e3e5411d0a11ca93e21a49a6c13edb49722d0',
  'src/share/report-summary.ts': '019ceed4fd83bfcc5e7861c724cd610f43c66116a97298dbb3ca9b2455f0c415',
  'src/share/report-time.ts': '009d7139f2eb7d3306bbbe097efcc2c738177c22a8b1e9eac0a1994e53b8491d',
  'src/share/save-file.ts': 'b27fa685b63a7550f06f109f36f1b9c4a0307d8ae0bc6d4ce6597fc2a8111108',
  'src/styles/app.css': 'f6e64b4277df7fc8c13919dc04d99c18d8b0675e9cc8bea5dd5ed51ccece19c7',
  'tsconfig.json': '57794fcc3fa2e24ef6efa169b783059a428876d6224ec9a1af7df4ad544f379a',
  'vite.config.ts': '290a5b2dce1a6333f8a87a21101ed88072702144deb2a9a81271b48c6b774859',
});

/**
 * Aggregate sha256 over `AFTER_PRODUCT_TREE_FILES`: paths sorted, each file
 * contributing `file\0<path>\0<per-file sha256 bytes>`.
 */
export const AFTER_PRODUCT_TREE_SHA256 =
  'd1579a4fb64cd9a5a0ca5e5dd62c626118bebb514c2c1c533d564350e4fd1d7d';

/** The pinned manifest and its aggregate digest as one value. */
export const AFTER_PRODUCT_TREE = Object.freeze({
  sha256: AFTER_PRODUCT_TREE_SHA256,
  files: AFTER_PRODUCT_TREE_FILES,
});

function collect(root, relativePath, files) {
  const absolute = join(root, relativePath);
  let stats;
  try {
    stats = lstatSync(absolute);
  } catch {
    throw new Error(
      `Product tree ${root} is missing "${relativePath}"; prepare the recorded ` +
        'commit before capturing.',
    );
  }
  if (stats.isSymbolicLink()) {
    throw new Error(
      `Product tree ${root} contains a symlink at "${relativePath}"; refusing ` +
        'to fingerprint it because one checkout could resolve elsewhere.',
    );
  }
  if (stats.isDirectory()) {
    for (const name of readdirSync(absolute).sort()) {
      if (IGNORED_FILE_NAMES.has(name)) {
        continue;
      }
      collect(root, `${relativePath}/${name}`, files);
    }
    return;
  }
  const posix = relativePath.split(sep).join('/');
  if (EXCLUDED_FILE.test(posix)) {
    return;
  }
  files.push(posix);
}

/** Root-level `.env*` files Vite loads into the build, if any exist. */
function rootEnvFiles(root) {
  return readdirSync(root)
    .filter((name) => ENV_FILE.test(name))
    .sort()
    .filter((name) => {
      const stats = lstatSync(join(root, name));
      return stats.isFile() && !stats.isSymbolicLink();
    });
}

/**
 * Deterministic aggregate sha256 over one `path -> per-file sha256` map.
 *
 * Paths are sorted and hashed as `file\0<posix path>\0<sha256 bytes>` so a
 * rename or an edit both change the aggregate. Invalid per-file hashes are
 * rejected instead of being silently truncated by `Buffer.from`.
 */
export function digestProductTreeFiles(files) {
  const digest = createHash('sha256');
  for (const file of Object.keys(files).sort()) {
    const fileSha256 = files[file];
    if (typeof fileSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(fileSha256)) {
      throw new Error(
        `Product tree manifest has an invalid sha256 for "${file}": ` +
          `${JSON.stringify(fileSha256)}`,
      );
    }
    digest.update(`file\0${file}\0`);
    digest.update(Buffer.from(fileSha256, 'hex'));
  }
  return digest.digest('hex');
}

/**
 * Deterministic digest of one checkout's product files.
 *
 * Returns the aggregate `sha256` and the `files` map it was computed from so
 * callers can diff the actual tree against the pinned manifest. Never reads
 * `node_modules`, `dist`, `evidence` or `tests`.
 */
export function computeProductTreeDigest(root) {
  const names = [];
  for (const top of PRODUCT_TREE_ROOTS) {
    collect(root, top, names);
  }
  for (const envFile of rootEnvFiles(root)) {
    names.push(envFile);
  }
  names.sort();
  const files = {};
  for (const file of names) {
    files[file] = createHash('sha256')
      .update(readFileSync(join(root, file)))
      .digest('hex');
  }
  return { sha256: digestProductTreeFiles(files), files };
}

/**
 * Categorise the difference between a pinned and an actual file manifest.
 *
 * `added` files exist only in `actual`, `removed` files only in `expected`,
 * and `modified` files exist in both with different per-file sha256. Every
 * list is sorted so error messages are reproducible.
 */
export function diffProductTree(expected, actual) {
  const added = [];
  const removed = [];
  const modified = [];
  for (const file of Object.keys(actual).sort()) {
    if (!Object.hasOwn(expected, file)) {
      added.push(file);
    } else if (expected[file] !== actual[file]) {
      modified.push(file);
    }
  }
  for (const file of Object.keys(expected).sort()) {
    if (!Object.hasOwn(actual, file)) {
      removed.push(file);
    }
  }
  return { added, removed, modified };
}

function describeProductTreeDrift(drift) {
  const lines = [];
  for (const [kind, files] of [
    ['added', drift.added],
    ['removed', drift.removed],
    ['modified', drift.modified],
  ]) {
    for (const file of files) {
      lines.push(`  ${kind}: ${file}`);
    }
  }
  return lines.join('\n');
}

/**
 * Fail before building unless `root` is exactly the pinned product tree.
 *
 * `expected` defaults to `AFTER_PRODUCT_TREE`; tests may pass a small fixture
 * manifest, but the capture path always relies on the default pin. The error
 * lists every added / removed / modified path and how to restore the recorded
 * tree, so callers can fix the checkout instead of re-labelling a drifted
 * build.
 */
export function assertProductTree(root, expected = AFTER_PRODUCT_TREE) {
  const actual = computeProductTreeDigest(root);
  const drift = diffProductTree(expected.files, actual.files);
  const expectedFileCount = Object.keys(expected.files).length;
  const actualFileCount = Object.keys(actual.files).length;
  const drifted =
    drift.added.length + drift.removed.length + drift.modified.length > 0;
  if (actual.sha256 === expected.sha256 && !drifted) {
    return actual.sha256;
  }
  const expectedSummary =
    `${expected.sha256} (${expectedFileCount} product files)`;
  const actualSummary = `${actual.sha256} (${actualFileCount} product files)`;
  const details = drifted
    ? `drifted files:\n${describeProductTreeDrift(drift)}`
    : `the pinned manifest digest is inconsistent with its file map ` +
      `(${AFTER_PRODUCT_COMMIT}).`;
  throw new Error(
    `Product tree ${root} does not match the pinned #905 After product tree ` +
      `(${AFTER_PRODUCT_COMMIT}):\n` +
      `  expected sha256: ${expectedSummary}\n` +
      `  actual sha256:   ${actualSummary}\n` +
      `${details}\n` +
      `Check out \`git archive ${AFTER_PRODUCT_COMMIT.slice(0, 8)}\` or update ` +
      'the pinned commit, manifest and digest together before re-capturing.',
  );
}

/**
 * Validate the `--after-commit` flag against the pinned product commit.
 *
 * The tree digest proves which sources were built; this equality check proves
 * the label written into `capture-report.json` names that same product commit,
 * so a valid looking 40-hex sha cannot be recorded against a different tree.
 */
export function assertRecordedAfterCommit(value) {
  if (value === null || value === undefined) {
    throw new Error(
      'Pass --after-commit <40-char product commit>; the pinned product-tree ' +
        'manifest checks that this checkout matches it.',
    );
  }
  if (!/^[0-9a-f]{40}$/.test(value)) {
    throw new Error(
      `--after-commit must be a full 40-character lowercase sha, got ` +
        `${JSON.stringify(value)}`,
    );
  }
  if (value !== AFTER_PRODUCT_COMMIT) {
    throw new Error(
      `--after-commit ${value} does not match the recorded product commit ` +
        `${AFTER_PRODUCT_COMMIT}; update the pinned commit and digest together ` +
        'before re-capturing.',
    );
  }
  return value;
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  try {
    const root = resolve(process.argv[2] ?? process.cwd());
    const { sha256, files } = computeProductTreeDigest(root);
    if (sha256 !== AFTER_PRODUCT_TREE_SHA256) {
      assertProductTree(root);
    }
    console.log(
      JSON.stringify({
        root,
        productTreeSha256: sha256,
        fileCount: Object.keys(files).length,
      }),
    );
  } catch (error) {
    console.error(
      `evidence/plan-905/provenance.mjs: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    process.exitCode = 1;
  }
}
