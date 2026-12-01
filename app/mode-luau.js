// Lua / Luau mode for Ace. Ace's own Lua mode only knows keywords and strings; this one
// also marks function names, parameters, calls, type annotations and the Luau additions
// (continue, type aliases, `interpolated strings`, 0b / 1_000 numbers, compound operators),
// which is what gives Lua code its Sublime Text look.
ace.define('ace/mode/luau', ['require', 'exports', 'module', 'ace/lib/oop', 'ace/mode/text', 'ace/mode/text_highlight_rules', 'ace/mode/folding/fold_mode'], function (require, exports) {
    'use strict';
    const oop = require('ace/lib/oop');
    const TextMode = require('ace/mode/text').Mode;
    const TextHighlightRules = require('ace/mode/text_highlight_rules').TextHighlightRules;
    const BaseFoldMode = require('ace/mode/folding/fold_mode').FoldMode;

    const NAME = '[A-Za-z_][A-Za-z0-9_]*';
    const TYPE = NAME + '(?:\\.' + NAME + ')*';
    const ESCAPE = '\\\\(?:[abfnrtvz\\\\"\'`]|x[0-9a-fA-F]{2}|u\\{[0-9a-fA-F]+\\}|\\d{1,3})';
    const LEVELS = [0, 1, 2, 3];   // [[ ]], [=[ ]=], [==[ ]==], [===[ ]===]
    const open = n => '\\[' + '='.repeat(n) + '\\[';
    const close = n => '\\]' + '='.repeat(n) + '\\]';

    const LuauHighlightRules = function () {
        const words = this.createKeywordMapper({
            'keyword': 'and|break|continue|do|else|elseif|end|export|for|if|in|local|not|or|repeat|return|then|until|while',
            'storage.type': 'function',
            'constant.language': 'true|false|nil',
            'variable.language': 'self',
            'support.function': 'assert|collectgarbage|dofile|error|gcinfo|getfenv|getmetatable|ipairs|load|loadfile|loadstring|' +
                'newproxy|next|pairs|pcall|print|rawequal|rawget|rawlen|rawset|require|select|setfenv|setmetatable|tonumber|' +
                'tostring|type|typeof|unpack|xpcall|warn|wait|delay|spawn|tick|time|elapsedTime',
            'support.constant': 'string|table|math|coroutine|os|io|debug|utf8|bit32|buffer|task|_G|_VERSION|game|workspace|script|plugin|shared',
            'support.class': 'Instance|Enum|Vector2|Vector3|Vector2int16|Vector3int16|CFrame|Color3|UDim|UDim2|Rect|Ray|Region3|' +
                'TweenInfo|NumberRange|NumberSequence|NumberSequenceKeypoint|ColorSequence|ColorSequenceKeypoint|BrickColor|' +
                'Random|DateTime|RaycastParams|OverlapParams|PhysicalProperties|Font|Faces|Axes|PathWaypoint|SharedTable',
        }, 'identifier');
        const quoted = quote => [
            { token: 'constant.language.escape', regex: ESCAPE },
            { token: 'string', regex: quote + '|$', next: 'start' },
            { defaultToken: 'string' },
        ];

        this.$rules = {
            start: [
                ...LEVELS.map(n => ({ token: 'comment', regex: '--' + open(n), next: 'comment' + n })),
                { token: 'comment', regex: '--.*$' },
                ...LEVELS.map(n => ({ token: 'string', regex: open(n), next: 'string' + n })),
                { token: 'string', regex: '"', next: 'qqstring' },
                { token: 'string', regex: "'", next: 'qstring' },
                { token: 'string', regex: '`', next: 'bqstring' },
                { token: 'constant.numeric', regex: '0[xX][0-9a-fA-F_]+|0[bB][01_]+|(?:\\d[\\d_]*(?:\\.(?!\\.)[\\d_]*)?|\\.\\d[\\d_]*)(?:[eE][+-]?\\d+)?' },

                // function a.b:c(params) and function(params)
                { token: ['storage.type', 'text', 'entity.name.function'], regex: '(function)(\\s+)(' + NAME + '(?:[.:]' + NAME + ')*)', next: 'signature' },
                { token: 'storage.type', regex: 'function\\b', next: 'signature' },
                // type Name = ..., export type Name<T> = ...
                { token: ['keyword', 'text', 'storage.type', 'text', 'entity.name.function'], regex: '(export)(\\s+)(type)(\\s+)(' + NAME + ')' },
                { token: ['text', 'storage.type', 'text', 'entity.name.function'], regex: '^(\\s*)(type)(\\s+)(' + NAME + ')(?=\\s*[=<])' },
                // name: Type, value :: Type, -> Type   (but not obj:method(...))
                { token: ['punctuation.operator', 'text', 'support.type'], regex: '(::?)(\\s*)(' + TYPE + ')(?![\\w.]|\\s*[({"\'`]|\\s*\\[=*\\[)' },
                { token: ['keyword.operator', 'text', 'support.type'], regex: '(->)(\\s*)(' + TYPE + ')' },
                // calls: name(...), name"...", name{...}
                { token: name => words(name) === 'identifier' ? 'support.function' : words(name), regex: NAME + '(?=\\s*(?:[({"\'`]|\\[=*\\[))' },
                { token: words, regex: NAME },

                { token: 'keyword.operator', regex: '\\.\\.\\.|\\.\\.=?|//=?|->|::|[+\\-*/%^#<>=~]=?' },
                { token: 'punctuation.operator', regex: '[.,;:]' },
                { token: 'paren.lparen', regex: '[\\[({]' },
                { token: 'paren.rparen', regex: '[\\])}]' },
                { token: 'text', regex: '\\s+' },
            ],
            // Between "function name" and its parameter list (Luau generics: function f<T>(...)).
            signature: [
                { token: 'support.type', regex: '<[^>(]*>' },
                { token: 'paren.lparen', regex: '\\(', next: 'parameters' },
                { token: 'text', regex: '\\s+' },
                { token: 'text', regex: '', next: 'start' },
            ],
            parameters: [
                { token: 'paren.lparen', regex: '\\(', push: 'parameters' },
                { token: 'paren.rparen', regex: '\\)', next: 'pop' },
                { token: ['punctuation.operator', 'text', 'support.type'], regex: '(:)(\\s*)(' + TYPE + ')' },
                { token: 'variable.parameter', regex: NAME },
                { token: 'keyword.operator', regex: '\\.\\.\\.|->|[?|&]' },
                { token: 'comment', regex: '--.*$' },
                { defaultToken: 'text' },
            ],
            qqstring: quoted('"'),
            qstring: quoted("'"),
            bqstring: [{ token: 'identifier', regex: '\\{[^{}`]*\\}' }, ...quoted('`')],
        };
        for (const n of LEVELS) {
            this.$rules['comment' + n] = [{ token: 'comment', regex: close(n), next: 'start' }, { defaultToken: 'comment' }];
            this.$rules['string' + n] = [{ token: 'string', regex: close(n), next: 'start' }, { defaultToken: 'string' }];
        }
        this.normalizeRules();
    };
    oop.inherits(LuauHighlightRules, TextHighlightRules);

    // Folding by indentation, as Sublime Text does.
    const FoldMode = function () {};
    oop.inherits(FoldMode, BaseFoldMode);
    FoldMode.prototype.getFoldWidget = function (session, foldStyle, row) {
        const indent = session.getLine(row).search(/\S/);
        if (indent < 0) return '';
        for (let next = row + 1; next < session.getLength(); next++) {
            const nextIndent = session.getLine(next).search(/\S/);
            if (nextIndent >= 0) return nextIndent > indent ? 'start' : '';
        }
        return '';
    };
    FoldMode.prototype.getFoldWidgetRange = function (session, foldStyle, row) {
        return this.indentationBlock(session, row);
    };

    const Mode = function () {
        this.HighlightRules = LuauHighlightRules;
        this.foldingRules = new FoldMode();
        this.$behaviour = this.$defaultBehaviour;
    };
    oop.inherits(Mode, TextMode);
    Mode.prototype.lineCommentStart = '--';
    Mode.prototype.blockComment = { start: '--[[', end: ']]' };
    Mode.prototype.$id = 'ace/mode/luau';
    exports.Mode = Mode;
});
