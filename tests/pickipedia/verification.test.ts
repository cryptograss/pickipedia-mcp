/**
 * PickiPedia's bot-edit verification: the wrapping (src/middleware/verification.ts).
 *
 * The cases here are all things that broke real pages on pickipedia.xyz, so
 * they're worth keeping honest. Carried over from scripts/check-verification.mjs,
 * which ran them against dist/ before this fork moved onto upstream v0.19.0;
 * the checks of the old REST revision fetch went with that fetch.
 */
import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import {
	wrapProseWithBotProposes,
	computeProtectedLines,
	buildLineSet,
	buildBlockSet,
	isExemptPage,
} from '../../src/middleware/verification.ts';

function check(name: string, condition: boolean, detail = ''): void {
	it(name, () => {
		expect(condition, detail).toBe(true);
	});
}

// The exact shape that shattered Cryptograss:Delivery-kid's infobox: a template
// whose parameter value is a multi-line <pre> block.
const infoboxWithArt = `{{Infobox resource
| image = <pre style="font-size:5px;">
  .-----.
 (  o o  )
  '-----'
</pre>
| role = the distributor
| type = Server
| namesake = [[wikipedia:The_Pizza_Tapes|The kid who leaked the pizza tapes]]
}}

delivery-kid is the official seedbox configuration of cryptograss.

===Releases===
* [[Special:Releases]]
* Some claim about releases that should get wrapped.`;

// Infobox with multi-line <pre> art
const out = wrapProseWithBotProposes(infoboxWithArt);

check('ASCII art survives untouched', out.includes("  .-----.\n (  o o  )\n  '-----'"));
check(
	'no wrapper injected inside the template',
	!out.split('\n}}')[0].includes('{{Bot_proposes'),
	out.split('\n').slice(0, 10).join('\n'),
);
check('infobox params untouched', out.includes('| role = the distributor'));
check('namesake pipe not escaped to {{!}}', out.includes('[[wikipedia:The_Pizza_Tapes|The kid'));
check('closing }} left alone', /\n\}\}\n/.test(out));
check(
	'prose after the template still gets wrapped',
	out.includes('{{Bot_proposes|delivery-kid is the official seedbox'),
);
check('heading untouched', out.includes('===Releases==='));
check('bare wikilink list item not wrapped', out.includes('* [[Special:Releases]]'));
check(
	'descriptive list item still wrapped',
	out.includes('* {{Bot_proposes|Some claim about releases'),
);

// Standalone <pre> block
const banner = `Intro prose here.

<pre>
 ___  ___
|   ||   |
</pre>

Closing prose here.`;
const bannerOut = wrapProseWithBotProposes(banner);
check('art inside pre survives', bannerOut.includes('|   ||   |'));
check('pipes in art not escaped', !bannerOut.includes('{{!}}   {{!}}{{!}}'));
check('prose before pre wrapped', bannerOut.includes('{{Bot_proposes|Intro prose here.'));
check('prose after pre wrapped', bannerOut.includes('{{Bot_proposes|Closing prose here.'));

// Ordinary prose (unchanged behaviour)
const plain = 'A claim about a banjo.\n\nAnother claim entirely.';
const plainOut = wrapProseWithBotProposes(plain);
check(
	'both paragraphs wrapped',
	(plainOut.match(/\{\{Bot_proposes\|/g) || []).length === 2,
	plainOut,
);

// Unbalanced braces
const strayOut = wrapProseWithBotProposes('Prose one.\n}}\nProse two.');
check(
	'stray }} does not swallow following prose',
	strayOut.includes('{{Bot_proposes|Prose two.'),
	strayOut,
);

const unclosedOut = wrapProseWithBotProposes(
	'{{Broken\n| a = 1\nProse that follows an unclosed template.',
);
check(
	'unclosed template protects rather than mangles',
	!unclosedOut.includes('{{Bot_proposes'),
	unclosedOut,
);

// buildLineSet() and wrapProseWithBotProposes() are two halves of one
// comparison. If they segment paragraphs differently, the lookup misses and
// unchanged prose is re-marked unverified — pickipedia#43.
// Diff round-trip across a <pre> block
const previousRevision = `Verified prose above the block.

<pre>
 ___  ___
|   ||   |
</pre>

Verified prose below the block.`;

const editedRevision = previousRevision + '\n\nA brand new claim just added.';
const roundTrip = wrapProseWithBotProposes(
	editedRevision,
	buildLineSet(previousRevision),
	buildBlockSet(previousRevision),
);

check(
	'unchanged prose above <pre> not re-wrapped',
	roundTrip.includes('Verified prose above the block.') &&
		!roundTrip.includes('{{Bot_proposes|Verified prose above'),
	roundTrip,
);
check(
	'unchanged prose below <pre> not re-wrapped',
	!roundTrip.includes('{{Bot_proposes|Verified prose below'),
	roundTrip,
);
check(
	'newly added prose IS wrapped',
	roundTrip.includes('{{Bot_proposes|A brand new claim just added.'),
	roundTrip,
);
check('art still intact after a diff-aware pass', roundTrip.includes('|   ||   |'));

// Diff round-trip across a multi-line template
const prevInfobox = `{{Infobox resource
| role = the distributor
}}

Verified prose after the infobox.`;
const editedInfobox = prevInfobox + '\n\nAnother new claim.';
const infoboxTrip = wrapProseWithBotProposes(
	editedInfobox,
	buildLineSet(prevInfobox),
	buildBlockSet(prevInfobox),
);

check(
	'unchanged prose after infobox not re-wrapped',
	!infoboxTrip.includes('{{Bot_proposes|Verified prose after'),
	infoboxTrip,
);
check(
	'new claim after infobox IS wrapped',
	infoboxTrip.includes('{{Bot_proposes|Another new claim.'),
	infoboxTrip,
);

// The edit from the bug report itself, replayed. Fixtures are revision 1982 of
// "Water tower" (the state before) and the source Magent submitted as revision
// 1983 — reconstructed by unwrapping what the middleware actually saved. That
// edit added one {{Ensemble}} template and nothing else, yet it came back with
// all five pre-existing paragraphs marked unverified.
// pickipedia#43, replayed
const fixture = (name: string) =>
	readFileSync(new URL(`./fixtures/pickipedia-43-${name}.wikitext`, import.meta.url), 'utf8');
const [prevRev, submitted] = [fixture('previous'), fixture('edit')];
const replayed = wrapProseWithBotProposes(submitted, buildLineSet(prevRev), buildBlockSet(prevRev));

check('adding one template wraps nothing else', !replayed.includes('{{Bot_proposes'), replayed);
check('no pipes mangled to {{!}}', !replayed.includes('{{!}}'), replayed);
// Before pickipedia-mcp#15 this asserted byte-identical output, because the
// added {{Ensemble}} was left unmarked — which is why the wiki then refused
// the edit for carrying no verification marker at all. Marking it is the fix,
// so what must hold now is narrower: the prose is untouched, and exactly the
// one template this edit introduced is marked.
check(
	'the {{Ensemble}} this edit adds IS marked',
	replayed.includes('<proposed by="Magent">') && replayed.includes('|Kenny Feinstein'),
	replayed,
);
check(
	'only that one template is marked',
	(replayed.match(/<proposed/g) || []).length === 1,
	replayed,
);
check(
	'the {{BandInfo}} that was already there is not marked',
	/<proposed by="Magent">\n\{\{Ensemble/.test(replayed),
	replayed,
);
check(
	'every pre-existing paragraph survives verbatim',
	[
		'Water Tower plays bluegrass but crappy.',
		'They started as a Foghorn Stringband tribute band in 2003.',
		'This band loves Foghorn so much',
	].every((t) => replayed.includes(t)),
	replayed,
);
// Keeps the fixture honest: run the same input with no previous revision and
// the original bug must come back. Asserted by naming the damage rather than
// counting wrappers, so reflowing the fixture can't quietly satisfy it.
const undiffed = wrapProseWithBotProposes(submitted);
check(
	'and without the diff it reproduces the reported damage',
	undiffed.includes('{{Bot_proposes|Water Tower plays bluegrass but crappy.') &&
		undiffed.includes('{{Bot_proposes|They started as a Foghorn Stringband'),
	undiffed,
);

// Direct region marking
const marks = computeProtectedLines(['plain', '{{T', '| x = 1', '}}', 'plain again']);
check(
	'template body and closer marked, plain lines not',
	JSON.stringify(marks) === JSON.stringify([false, true, true, true, false]),
	JSON.stringify(marks),
);

// pickipedia-mcp#15: a bot edit that adds only a template used to produce no
// marker at all, so the claim escaped review and the wiki refused the edit
// (cryptograss/pickipedia#85). The podcast firehose (pickipedia#38) is entirely
// this shape: an infobox and semantic annotations, no prose.
// Marking new template calls
const episode = `{{PodcastEpisode
|podcast=Bluegrass Jam Along
|guest=Molly Tuttle
|date=2025-01-15
}}`;
const prevPage = 'Some verified prose about the podcast.';
const added = wrapProseWithBotProposes(
	prevPage + '\n\n' + episode,
	buildLineSet(prevPage),
	buildBlockSet(prevPage),
);

check('a newly added template call is marked', added.includes('<proposed by="Magent">'), added);
check(
	'the template itself is untouched inside the tag',
	added.includes('|guest=Molly Tuttle') && !added.includes('{{!}}'),
	added,
);
check(
	'the tag wraps the whole call, not each line',
	(added.match(/<proposed/g) || []).length === 1,
	added,
);
check(
	'unchanged prose beside it is not re-wrapped',
	!added.includes('{{Bot_proposes|Some verified prose'),
	added,
);

const unchanged = wrapProseWithBotProposes(
	prevPage + '\n\n' + episode + '\n\nA new sentence.',
	buildLineSet(prevPage + '\n\n' + episode),
	buildBlockSet(prevPage + '\n\n' + episode),
);
check(
	'a template already on the page is NOT re-marked',
	!unchanged.includes('<proposed'),
	unchanged,
);
check(
	'but new prose alongside it still is',
	unchanged.includes('{{Bot_proposes|A new sentence.'),
	unchanged,
);

// What must NOT be marked
const q = 'Intro.\n\n{{#ask: [[Has venue::The Station Inn]]\n|?Has artist\n}}';
check(
	'a parser function is furniture, not a claim',
	!wrapProseWithBotProposes(q, buildLineSet('Intro.'), buildBlockSet('Intro.')).includes(
		'<proposed',
	),
);
check(
	'a heading is not marked',
	!wrapProseWithBotProposes('== Shows ==', undefined, new Map()).includes('<proposed'),
);
check(
	'a bare category is not marked',
	!wrapProseWithBotProposes('[[Category:Shows]]', undefined, new Map()).includes('<proposed'),
);
check(
	'an already-marked call is not double-marked',
	!wrapProseWithBotProposes(
		'<proposed by="Magent">\n{{Ensemble|Kenny}}\n</proposed>',
		undefined,
		new Map(),
	).includes('<proposed by="Magent">\n<proposed'),
);
check(
	'a template that supports status gets status=proposed, not the tag',
	(() => {
		const out = wrapProseWithBotProposes(
			'{{Show\n|artists=Billy Strings\n}}',
			undefined,
			new Map(),
		);
		return out.includes('status=proposed') && !out.includes('<proposed');
	})(),
);

// Block segmentation
check(
	'a template does not swallow the paragraph after it',
	wrapProseWithBotProposes(
		'{{Infobox\n| a = 1\n}}\nProse right after.',
		undefined,
		new Map(),
	).includes('{{Bot_proposes|Prose right after.'),
	wrapProseWithBotProposes('{{Infobox\n| a = 1\n}}\nProse right after.', undefined, new Map()),
);
check(
	'buildBlockSet and the wrapper agree on block boundaries',
	buildBlockSet(episode).size === 1,
	JSON.stringify([...buildBlockSet(episode)]),
);

// Inline content that holds a template call cannot go through the template
// wrapper: escaping its pipes to {{!}} leaves the inner call unparsed, and the
// reader is shown raw wikitext where a citation should be.
// Inline content holding a template call

const citedItem = '* Tunes down a half step.{{Src|video|cid=Bafy123|t=14:32}}';
const citedItemOut = wrapProseWithBotProposes(citedItem, new Map(), new Map());
check(
	'a list item with a citation is marked with the tag, not the template',
	citedItemOut.includes('<proposed by="Magent">') && !citedItemOut.includes('{{Bot_proposes'),
	citedItemOut,
);
check(
	'the citation keeps its pipes',
	citedItemOut.includes('{{Src|video|cid=Bafy123|t=14:32}}') && !citedItemOut.includes('{{!}}'),
	citedItemOut,
);
check('the list prefix survives', citedItemOut.startsWith('* '), citedItemOut);

const citedProse = 'He tunes down a half step.{{Src|video|cid=Bafy123|t=14:32}}';
const citedProseOut = wrapProseWithBotProposes(citedProse, new Map(), new Map());
check(
	'prose with a citation is marked with the tag too',
	citedProseOut.includes('<proposed by="Magent">') && !citedProseOut.includes('{{!}}'),
	citedProseOut,
);

// An equals sign makes a {{Bot_proposes}} payload a named parameter: the line
// renders as {{{1}}} and the claim is gone from the page (re, #connectome, 17 Dec
// 2026). A URL's query string is enough, and so is a parameter named in <code>.
const queryProse =
	'Edit it at [https://pickipedia.xyz/index.php?title=John_Beck&action=edit the page].';
const queryProseOut = wrapProseWithBotProposes(queryProse, new Map(), new Map());
check(
	'prose with an equals sign is marked with the tag, not the template',
	queryProseOut === `<proposed by="Magent">${queryProse}</proposed>`,
	queryProseOut,
);
const equalsItem = '* The band in the middle: <code>/bacon?band=Della Mae</code>.';
const equalsItemOut = wrapProseWithBotProposes(equalsItem, new Map(), new Map());
check(
	'a list item with an equals sign is marked with the tag, and keeps its prefix',
	equalsItemOut ===
		'* <proposed by="Magent">The band in the middle: <code>/bacon?band=Della Mae</code>.</proposed>',
	equalsItemOut,
);

// The old path is still the right one for everything else, and this fix should
// not change the shape of ordinary bot prose.
const untemplatedOut = wrapProseWithBotProposes('He plays a 1923 Loar.', new Map(), new Map());
check(
	'plain prose still gets {{Bot_proposes}}',
	untemplatedOut.includes('{{Bot_proposes|He plays a 1923 Loar.|by=Magent}}'),
	untemplatedOut,
);

const pipedOut = wrapProseWithBotProposes('Tuned A|E|A|E on that cut.', new Map(), new Map());
check('a bare pipe in plain prose is still escaped', pipedOut.includes('{{!}}'), pipedOut);

// Every bot edit after the first re-runs the wrapper over a page that is
// already marked. Marking a second time is pickipedia#43.
// A verbatim block holds content the bot added, so it wants a marker like
// anything else. It was falling through unmarked — and since the wiki-side gate
// now asks for a marker on every new line, that meant a bot could not add a
// <pre> block to any page at all.
// Verbatim blocks

const preBlock = '<pre class="guest-patterns">\n^S\\d+E\\d+ - (?P<guest>.+)$\n</pre>';
const preOut = wrapProseWithBotProposes(preBlock, new Map(), new Map());
check('a new <pre> block is marked', preOut.includes('<proposed by="Magent">'), preOut);
check(
	'its contents are left exactly alone',
	preOut.includes('^S\\d+E\\d+ - (?P<guest>.+)$'),
	preOut,
);
check(
	'the class attribute survives, since config is found by it',
	preOut.includes('class="guest-patterns"'),
	preOut,
);

check(
	'a <nowiki> block is marked too',
	wrapProseWithBotProposes('<nowiki>\n{{not a call}}\n</nowiki>', new Map(), new Map()).includes(
		'<proposed',
	),
);

check(
	'an already-marked block is not marked again',
	(
		wrapProseWithBotProposes(
			'<proposed by="Magent">\n<pre>\nx\n</pre>\n</proposed>',
			new Map(),
			new Map(),
		).match(/<proposed/g) || []
	).length === 1,
);

check(
	'a <pre> already on the page is not marked on a later edit',
	(() => {
		const once = wrapProseWithBotProposes(preBlock, new Map(), new Map());
		const twice = wrapProseWithBotProposes(once, buildLineSet(once), buildBlockSet(once));
		return (twice.match(/<proposed/g) || []).length === 1;
	})(),
);

// Marking is idempotent

function remark(source: string) {
	const once = wrapProseWithBotProposes(source, new Map(), new Map());
	return wrapProseWithBotProposes(once, buildLineSet(once), buildBlockSet(once));
}

check(
	'a tagged list item is not marked a second time',
	(remark(citedItem).match(/<proposed/g) || []).length === 1,
	remark(citedItem),
);
check(
	'tagged prose is not marked a second time',
	(remark(citedProse).match(/<proposed/g) || []).length === 1,
	remark(citedProse),
);
check(
	'plain prose is not marked a second time',
	(remark('He plays a 1923 Loar.').match(/Bot_proposes/g) || []).length === 1,
	remark('He plays a 1923 Loar.'),
);

const taggedItem = '* <proposed by="Magent">Tunes down.{{Src|video|cid=X}}</proposed>';
check(
	'a tagged line normalizes back to its bare content',
	buildLineSet(taggedItem).has('Tunes down.{{Src|video|cid=X}}'),
	JSON.stringify([...buildLineSet(taggedItem)]),
);

// A bot regenerating a page sends plain prose. Whatever markers a human left on
// that prose have to come back — otherwise a rewrite silently strips a pending
// proposal, or worse, replaces somebody's verification with an unverified badge
// from a bot. No error is raised in either case; the badge simply changes.
// Rewriting a page keeps what humans left on it

function rewrite(oldSrc: string, newSrc: string) {
	return wrapProseWithBotProposes(newSrc, buildLineSet(oldSrc), buildBlockSet(oldSrc));
}

const proposed = '{{Bot_proposes|Bill Monroe played a Gibson F-5.|by=Magent}}';
check(
	'a pending proposal survives a clean rewrite',
	rewrite(proposed, 'Bill Monroe played a Gibson F-5.') === proposed,
	rewrite(proposed, 'Bill Monroe played a Gibson F-5.'),
);

// {{verified}} and {{source}} follow the sentence rather than wrapping it, so
// they differ from the bot's plain prose by a suffix. Compared as-is they never
// match, which is exactly how a verification gets thrown away.
const verified = 'Bill Monroe played a Gibson F-5.{{verified|I was there}}';
check(
	'a human verification survives a clean rewrite',
	rewrite(verified, 'Bill Monroe played a Gibson F-5.') === verified,
	rewrite(verified, 'Bill Monroe played a Gibson F-5.'),
);

const cited = 'Born in 1911.{{source|https://example.com/bio}}';
check(
	'a {{source}} citation survives too',
	rewrite(cited, 'Born in 1911.') === cited,
	rewrite(cited, 'Born in 1911.'),
);

const verifiedItem = '* Played the Ryman in 1998.{{verified|per setlist.fm}}';
check(
	'a verified list item survives',
	rewrite(verifiedItem, '* Played the Ryman in 1998.') === verifiedItem,
	rewrite(verifiedItem, '* Played the Ryman in 1998.'),
);

check(
	'a genuinely new claim beside verified content is still marked',
	(() => {
		const out = rewrite(verified, 'Bill Monroe played a Gibson F-5.\n\nHe tuned it high.');
		return (
			out.includes('{{verified|I was there}}') && out.includes('{{Bot_proposes|He tuned it high.')
		);
	})(),
);

check(
	'changed prose is marked rather than restored',
	rewrite(verified, 'Bill Monroe played a Martin.').includes(
		'{{Bot_proposes|Bill Monroe played a Martin.',
	),
);

// The block half of the same problem, and the one that fails in the dangerous
// direction. A <proposed> wrapper that disappears means bot content nobody has
// reviewed stops looking unreviewed — it fails open, where losing a
// verification merely fails closed and somebody re-ticks it.
//
// This is the case the podcast firehose will hit: episode pages get
// regenerated from feed data on a timer, so every run is a clean rewrite.
// Rewriting a page keeps its <proposed> blocks

const proposedBlock =
	'<proposed by="Magent">\n' + '{{PodcastEpisode|title=Ep 1|guest=Del McCoury}}\n</proposed>';
const bareBlock = '{{PodcastEpisode|title=Ep 1|guest=Del McCoury}}';

check(
	'an unreviewed block stays unreviewed after a clean rewrite',
	rewrite(proposedBlock, bareBlock) === proposedBlock,
	rewrite(proposedBlock, bareBlock),
);

check(
	'changed data is still marked, not restored',
	(() => {
		const out = rewrite(proposedBlock, '{{PodcastEpisode|title=Ep 1|guest=Ronnie McCoury}}');
		return out.includes('Ronnie McCoury') && out.includes('<proposed');
	})(),
	rewrite(proposedBlock, '{{PodcastEpisode|title=Ep 1|guest=Ronnie McCoury}}'),
);

const proposedPre =
	'<proposed by="Magent">\n<pre class="guest-patterns">\n^A$\n</pre>\n</proposed>';
check(
	'a marked <pre> config block survives too',
	rewrite(proposedPre, '<pre class="guest-patterns">\n^A$\n</pre>') === proposedPre,
	rewrite(proposedPre, '<pre class="guest-patterns">\n^A$\n</pre>'),
);

// A Mood's to-do list is a working list, not claims: never marked.
check("a Mood's to-do list is exempt", isExemptPage('Cryptograss:Moods/magenta-interface/todo'));
check('as the API spells it too', isExemptPage('Cryptograss:Moods/jams_and_events/todo'));
check(
	'other Cryptograss pages are not',
	!isExemptPage('Cryptograss:Moods/magenta-interface') &&
		!isExemptPage('Cryptograss:Magenta 26 Million') &&
		!isExemptPage('Cryptograss:Moods/a/b/todo'),
);
check('a main-namespace page named like one is not', !isExemptPage('Moods/x/todo'));
check(
	'exempt namespaces still are',
	isExemptPage('Template:Infobox') &&
		isExemptPage('User_talk:JMyles') &&
		isExemptPage('User talk:JMyles') &&
		isExemptPage('Cryptograss talk:Moods') &&
		isExemptPage('VersionControl talk:Contemplations/Whirly'),
);
// VersionControl: its copies are exempt, and what we write there is not (Justin, #ramp,
// 15 Dec 2026). A contemplation is prose an emergent writes; a pull request's page is
// GitHub's word, overwritten at the next look.
check(
	"VersionControl's copies are exempt",
	isExemptPage('VersionControl:PRs/magenta/295') &&
		isExemptPage('VersionControl:PRs/magent-cryptograss/blox-office/10') &&
		isExemptPage('VersionControl:Branches/pickipedia/blu/album-art') &&
		isExemptPage('VersionControl:Issues/arthel/160') &&
		isExemptPage('VersionControl:Deploys/maybelle/26633221') &&
		isExemptPage('VC:PRs/magenta/295') &&
		isExemptPage('VersionControl:Branches/magenta/magent/road_chimes'),
);
check(
	"a Mood's to-do list there is exempt, as in Cryptograss",
	isExemptPage('VersionControl:Todo/ramp') && isExemptPage('VC:Todo/jams_and_events'),
);
check(
	'the rest of VersionControl is marked',
	!isExemptPage('VersionControl:Contemplations/Whirly') &&
		!isExemptPage('VC:Contemplations/Deep search') &&
		!isExemptPage('VersionControl:Todo/ramp/archive') &&
		!isExemptPage('VersionControl:PRs') &&
		!isExemptPage('VersionControl:Model') &&
		!isExemptPage('VersionControl:magenta/295'),
);
check(
	'Property and Category namespaces remain non-exempt (require verification)',
	!isExemptPage('Category:Pull requests') && !isExemptPage('Property:Worked on by'),
);
// An emergent's journal is its own notes, not claims: the Agent namespace
// renamed to Emergent (pickipedia#158) stays exempt under both names.
check(
	'the Emergent namespace is exempt like Agent',
	isExemptPage('Emergent:Blu/Journal/26274917') &&
		isExemptPage('Agent:Magent/Journal/26273591') &&
		!isExemptPage('Emergent Blu/Journal'),
);

// A room's calendar, written out from a picture that is on the page beside it.
check(
	'the Calendar namespace is exempt, and a page that only starts with the word is not',
	isExemptPage("Calendar:Ruby's Elixir/2026-12") &&
		!isExemptPage("Ruby's Elixir calendar, December 2026") &&
		!isExemptPage('Calendar of shows'),
);

// The wiki's gate (PickiPediaVerification, firstUnmarkedNewLine) compares
// revisions line by line: every line of the saved text must already be on the
// page, sit inside a marker, or be a line that cannot carry one. A cut-down
// copy of it, so these checks ask the question the wiki will actually ask.
function gateRefuses(oldSrc: string, savedSrc: string): string | null {
	const norm = (l: string) => l.replace(/\s+/g, ' ').trim();
	const existing = new Set(oldSrc.split('\n').map(norm).filter(Boolean));
	const lines = savedSrc.split('\n');
	let inTag = false;
	for (const line of lines) {
		let marked = inTag;
		if (inTag) {
			inTag = !/<\/proposed\s*>/i.test(line);
		} else if (/<proposed[\s>]/i.test(line)) {
			marked = true;
			inTag = !/<\/proposed\s*>/i.test(line);
		}
		if (/\{\{Bot_proposes/i.test(line)) {
			marked = true;
		}
		const n = norm(line);
		const exempt =
			/^(==|\[\[Category:|\{\||\|\}|\||!|\}\}$)/.test(n) || /^[*#:;]+\s*\[\[[^\]]+\]\]\s*$/.test(n);
		if (n && !marked && !existing.has(n) && !exempt) {
			return n;
		}
	}
	return null;
}

// pickipedia-mcp#25. Arkansauce's photo caption ran over two lines. Adding a
// section elsewhere on the page came back with the caption joined into one
// line, which the gate had never seen, and every edit to the page was refused.
const twoLineCaption = "[[File:Band.jpg|200px|right|thumb|\n''The band on stage.]]";
const captionPage = `Intro sentence.\n\n${twoLineCaption}\n\n== Lineup ==\n\nTBD.`;
const captionEdit = captionPage.replace('TBD.', '* {{m|Tom Andersen}} — bass');
const captionOut = rewrite(captionPage, captionEdit);

check(
	'a two-line caption comes back on two lines',
	captionOut.includes(twoLineCaption),
	captionOut,
);
check(
	'the new lineup is still marked',
	captionOut.includes('<proposed by="Magent">{{m|Tom Andersen}} — bass</proposed>'),
	captionOut,
);
check(
	'the gate accepts the edit',
	gateRefuses(captionPage, captionOut) === null,
	`refused on: ${gateRefuses(captionPage, captionOut)}`,
);

const wrappedProse = 'Bill Monroe was born\nin Rosine, Kentucky.';
check(
	'a clean rewrite of wrapped prose is byte for byte',
	rewrite(wrappedProse, wrappedProse) === wrappedProse,
	rewrite(wrappedProse, wrappedProse),
);
check(
	"rewrapping it onto one line restores the page's own line breaks",
	rewrite(wrappedProse, 'Bill Monroe was born in Rosine, Kentucky.') === wrappedProse,
	rewrite(wrappedProse, 'Bill Monroe was born in Rosine, Kentucky.'),
);

// A marker opening a line is read as a template block and never reaches the
// paragraph code, so the case worth checking is a marker at the end of prose.
const verifiedTwoLines = 'Bill Monroe was born\nin Rosine, Kentucky.{{verified|I was there}}';
check(
	'an already-verified paragraph keeps its line breaks too',
	rewrite('', verifiedTwoLines) === verifiedTwoLines,
	rewrite('', verifiedTwoLines),
);

const tightList = '*Played the Ryman.';
check(
	'an unchanged list item keeps its own spacing',
	rewrite(tightList, tightList) === tightList,
	rewrite(tightList, tightList),
);

check(
	'a list item is not restored from a multi-line paragraph',
	!rewrite('Played the\nRyman.', '* Played the Ryman.').includes('\n'),
	rewrite('Played the\nRyman.', '* Played the Ryman.'),
);

// A find-replace on Cryptograss:Emergents/Wake saved nothing (magent,
// #interfaces, 5 Nov 2026). The page held an unverified
// <proposed by="re">{{Sent to agents|...}}</proposed>: the tag's open line
// counted its {{ and the close line, skipped as "inside the tag", never counted
// its }}, so the depth stayed at one and every line after it was protected as
// one block. That block's key kept only the first <proposed> payload, so the
// edited block and the stored block had the same key, and the stored one went
// back: the edit vanished and the wiki said "no change".
const afterProposed = computeProtectedLines([
	'<proposed by="re">{{Sent to agents|dial=line|value=reorient|text=What you knew is in the record.',
	'}}</proposed>',
	'',
	"'''typing''': someone is typing.",
	'{{Sent to agents|dial=line|value=typing|text=Right now, here: {said}.',
	'}}',
]);
check(
	'a <proposed> around a template call ends with its closing line, not the page',
	JSON.stringify(afterProposed) === JSON.stringify([true, true, false, false, true, true]),
	JSON.stringify(afterProposed),
);
const preInTemplate = computeProtectedLines([
	'{{Infobox',
	'| image = <pre>',
	'art }} here',
	'</pre>',
	'}}',
	'plain',
]);
check(
	'a <pre> inside a template parameter keeps the template open until its own }}',
	JSON.stringify(preInTemplate) === JSON.stringify([true, true, true, true, true, false]),
	JSON.stringify(preInTemplate),
);
const wakePage = [
	'== The words sent ==',
	'',
	"'''reorient''': a new Mood's first wake.",
	'',
	'<proposed by="re">{{Sent to agents|dial=line|value=reorient|text=What you knew is in the record.',
	'}}</proposed>',
	'',
	"'''typing''': someone is typing.",
	'',
	'{{Sent to agents|dial=line|value=typing|text=Right now, here: {said}.',
	'}}',
].join('\n');
const wakeEdited = wakePage.replace(
	"'''typing''': someone is typing.",
	"'''local-time''': what time it is where each is.\n\n{{Sent to agents|dial=line|value=local-time|text=Local time: {said}.\n}}\n\n'''typing''': someone is typing.",
);
const wakeMarked = wrapProseWithBotProposes(
	wakeEdited,
	buildLineSet(wakePage),
	buildBlockSet(wakePage),
	'Magent',
);
check(
	'an edit below an unverified <proposed> template call is kept, and marked',
	wakeMarked.includes('<proposed by="Magent">\n{{Sent to agents|dial=line|value=local-time') &&
		wakeMarked.includes(
			"{{Bot_proposes|'''local-time''': what time it is where each is.|by=Magent}}",
		),
	wakeMarked,
);
check(
	'and what was there before it goes back as it was, the proposal and all',
	wakeMarked.includes('<proposed by="re">{{Sent to agents|dial=line|value=reorient') &&
		wakeMarked.includes(
			'{{Sent to agents|dial=line|value=typing|text=Right now, here: {said}.\n}}',
		) &&
		!wakeMarked.includes('<proposed by="Magent">{{Sent to agents|dial=line|value=typing'),
	wakeMarked,
);
