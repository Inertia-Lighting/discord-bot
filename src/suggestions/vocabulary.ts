// ------------------------------------------------------------//
//    Copyright (c) Inertia Lighting, Some Rights Reserved    //
// ------------------------------------------------------------//

// Different words members use for the same thing. The duplicate check uses these to find
// topics that are worded differently, such as "led wall" for "image screens".
//
// Each line is one thing. The entries are regular expressions in lower case, limited to
// what JavaScript and Postgres both understand. Add a line when members keep missing a topic.

const SAME_THING: string[][] = [
    [
        'image screens?',
        'led screens?',
        'led (video )?walls?',
        'led displays?',
        'video (screens?|walls?)',
        'visual screens?',
        'visuals?',
        'visuali[sz]ers?',
    ],
    ['haze', 'hazers?', 'fog', 'foggers?', 'smoke'],
    ['pyros?', 'pyrotechnics?', 'fireworks?'],
    ['follow ?spots?', 'follow ?spotlights?', 'spotlights?'],
    ['source ?(fours?|4s?)', 's4s?'],
    ['c-?lights?', 'c lights?'],
    ['chain hoists?', 'moving truss(es)?', 'truss (lift|hoist|motor)s?', 'hoists?'],
    ['(live )?camera feeds?', 'live (feed|camera|video)s?', 'imag'],
    ['(light(ing)? )?(consoles?|desks?)', '(grand)?ma ?[23]'],
    ['mics?', 'microphones?'],
    ['key ?binds?', 'hot ?keys?', 'shortcuts?'],
    ['speakers?', 'sound systems?', 'line arrays?'],
    ['disco balls?', 'mirror ?balls?'],
    ['wrist ?bands?', 'pixmob'],
    ['co2', 'cryo'],
    ['curtains?', 'drapes?'],
];

/* the words must stand on their own, so "imag" does not match "image" */
const SAME_THING_PATTERNS = SAME_THING.map((words) => `(^|[^a-z0-9])(${words.join('|')})($|[^a-z0-9])`);

/**
 * Returns a regular expression that matches every way of wording the things mentioned in a text,
 * or null when the text mentions none of them. Meant for lower case text.
 */
export function sameThingPattern(text: string): string | null {
    const lower_case_text = text.toLowerCase();
    const patterns = SAME_THING_PATTERNS.filter((pattern) => new RegExp(pattern).test(lower_case_text));

    return patterns.length > 0 ? patterns.join('|') : null;
}
