import { describe, it, expect } from 'vitest'
import {
  safeRegExp,
  parseStRegexLiteral,
  convertStRegexScript,
  filterRegexRulesForCharacter,
  filterSaveTimeRegexRules,
  filterContextRegexRules,
  resolveDisplayRegexRules,
  applyDisplayRegexRules,
  resolvePromptRegexRules,
  applyPromptRegexRules,
  ruleMatchesScope,
  ruleMatchesStage,
  ruleTriggers,
  applyRuleOnce,
  applyRegexRules,
  findStopIndex,
  truncateAtStop,
  collectStopStrings,
} from '../../../shared/chat-core/regex'
import type { RegexRule } from '../../../shared/types'

function makeRule(overrides: Partial<RegexRule> = {}): RegexRule {
  return {
    id: 'r1',
    name: '测试规则',
    pattern: 'foo',
    replacement: 'bar',
    flags: 'g',
    enabled: true,
    scope: 'both',
    ...overrides,
  }
}

describe('safeRegExp', () => {
  it('合法正则创建成功', () => {
    expect(safeRegExp('a+b', 'gi')).toBeInstanceOf(RegExp)
  })

  it('非法正则返回 null', () => {
    expect(safeRegExp('(unclosed')).toBeNull()
  })

  it('超长模式返回 null（ReDoS 防护）', () => {
    expect(safeRegExp('a'.repeat(600))).toBeNull()
  })

  it('空模式返回 null', () => {
    expect(safeRegExp('')).toBeNull()
  })
})

describe('ruleMatchesScope', () => {
  it('both 同时匹配 input 和 output', () => {
    expect(ruleMatchesScope(makeRule({ scope: 'both' }), 'input')).toBe(true)
    expect(ruleMatchesScope(makeRule({ scope: 'both' }), 'output')).toBe(true)
  })

  it('指定 scope 只匹配对应方向', () => {
    expect(ruleMatchesScope(makeRule({ scope: 'input' }), 'input')).toBe(true)
    expect(ruleMatchesScope(makeRule({ scope: 'input' }), 'output')).toBe(false)
  })
})

describe('ruleMatchesStage', () => {
  it('text 规则在 text 阶段生效（input/output 均可）', () => {
    expect(ruleMatchesStage(makeRule({ stage: 'text' }), 'input', 'text')).toBe(true)
    expect(ruleMatchesStage(makeRule({ stage: 'text' }), 'output', 'text')).toBe(true)
  })

  it('markdown 规则仅 output 的 markdown 阶段生效', () => {
    expect(ruleMatchesStage(makeRule({ stage: 'markdown' }), 'output', 'markdown')).toBe(true)
    expect(ruleMatchesStage(makeRule({ stage: 'markdown' }), 'input', 'text')).toBe(false)
    expect(ruleMatchesStage(makeRule({ stage: 'markdown' }), 'output', 'text')).toBe(false)
    expect(ruleMatchesStage(makeRule({ stage: 'markdown' }), 'input', 'markdown')).toBe(false)
  })

  it('stage 缺省视为 text', () => {
    expect(ruleMatchesStage(makeRule({ stage: undefined }), 'output', 'text')).toBe(true)
    expect(ruleMatchesStage(makeRule({ stage: undefined }), 'output', 'markdown')).toBe(false)
  })
})

describe('ruleTriggers', () => {
  it('无触发器总是执行', () => {
    expect(ruleTriggers(makeRule(), '任意文本')).toBe(true)
  })

  it('匹配触发正则才执行', () => {
    const rule = makeRule({ triggerPattern: '\\*\\*', triggerFlags: 'i' })
    expect(ruleTriggers(rule, '这是 **粗体**')).toBe(true)
    expect(ruleTriggers(rule, '普通文本')).toBe(false)
  })

  it('非法触发正则不执行', () => {
    expect(ruleTriggers(makeRule({ triggerPattern: '(' }), '文本')).toBe(false)
  })
})

describe('applyRuleOnce', () => {
  it('执行替换', () => {
    const r = applyRuleOnce('foo foo', makeRule())
    expect(r.text).toBe('bar bar')
    expect(r.replaced).toBe(true)
  })

  it('未命中不替换', () => {
    const r = applyRuleOnce('nothing here', makeRule())
    expect(r.text).toBe('nothing here')
    expect(r.replaced).toBe(false)
  })

  it('触发器不满足时跳过', () => {
    const rule = makeRule({ triggerPattern: 'xyz' })
    expect(applyRuleOnce('foo', rule).replaced).toBe(false)
  })

  it('禁用规则跳过', () => {
    expect(applyRuleOnce('foo', makeRule({ enabled: false })).replaced).toBe(false)
  })

  it('非法模式跳过', () => {
    expect(applyRuleOnce('foo', makeRule({ pattern: '(' })).replaced).toBe(false)
  })

  it('支持 $1 捕获组替换', () => {
    const rule = makeRule({ pattern: '(foo) (bar)', replacement: '$2-$1' })
    expect(applyRuleOnce('foo bar', rule).text).toBe('bar-foo')
  })
})

describe('applyRegexRules', () => {
  it('按 scope 过滤规则', () => {
    const rules = [
      makeRule({ id: 'in', scope: 'input', pattern: 'a', replacement: 'A' }),
      makeRule({ id: 'out', scope: 'output', pattern: 'b', replacement: 'B' }),
    ]
    expect(applyRegexRules('ab', rules, 'input', 'text').text).toBe('Ab')
    expect(applyRegexRules('ab', rules, 'output', 'text').text).toBe('aB')
  })

  it('按阶段链式应用（text 后 markdown）', () => {
    const rules = [
      makeRule({ id: 't', stage: 'text', pattern: 'foo', replacement: '**粗**' }),
      makeRule({ id: 'm', stage: 'markdown', pattern: '\\*\\*', replacement: '__' }),
    ]
    // output：text 规则生成 **粗**，markdown 规则再转 __
    expect(applyRegexRules('foo', rules, 'output', 'text').text).toBe('**粗**')
    const afterMd = applyRegexRules('**粗**', rules, 'output', 'markdown')
    expect(afterMd.text).toBe('__粗__')
    // markdown 规则在 input 不生效
    expect(applyRegexRules('foo', rules, 'input', 'text').text).toBe('**粗**')
  })

  it('统计 applied 与 matched', () => {
    const rules = [
      makeRule({ id: 'a', pattern: 'x', replacement: 'y' }),
      makeRule({ id: 'b', pattern: 'zzz', replacement: 'q' }),
    ]
    const r = applyRegexRules('x x', rules, 'output', 'text')
    expect(r.applied).toBe(2)
    expect(r.matched).toBe(1)
    expect(r.text).toBe('y y')
  })

  it('空文本或空规则快速返回', () => {
    expect(applyRegexRules('', [makeRule()], 'output', 'text')).toEqual({ text: '', applied: 0, matched: 0 })
    expect(applyRegexRules('abc', [], 'output', 'text')).toEqual({ text: 'abc', applied: 0, matched: 0 })
  })
})

describe('findStopIndex / truncateAtStop', () => {
  it('找到第一个停止字符串位置', () => {
    expect(findStopIndex('hello 【END】 world', ['【END】', '<|endoftext|>'])).toBe(6)
    expect(findStopIndex('a<|endoftext|>b', ['【END】', '<|endoftext|>'])).toBe(1)
  })

  it('多个停止字符串取最早命中', () => {
    expect(findStopIndex('x<|endoftext|>y【END】z', ['【END】', '<|endoftext|>'])).toBe(1)
  })

  it('未命中返回 -1', () => {
    expect(findStopIndex('普通文本', ['【END】'])).toBe(-1)
    expect(findStopIndex('', ['a'])).toBe(-1)
    expect(findStopIndex('abc', [])).toBe(-1)
  })

  it('truncateAtStop 截断到停止位置并去尾空白', () => {
    const r = truncateAtStop('你好世界【END】剩余内容', ['【END】'])
    expect(r.stopped).toBe(true)
    expect(r.text).toBe('你好世界')
  })

  it('未命中原样返回', () => {
    const r = truncateAtStop('正常输出', ['【END】'])
    expect(r.stopped).toBe(false)
    expect(r.text).toBe('正常输出')
  })
})

describe('collectStopStrings', () => {
  it('收集启用 output 规则的停止字符串（去空去重）', () => {
    const rules = [
      makeRule({ id: 'a', scope: 'output', stopStrings: ['【END】', '<end>'] }),
      makeRule({ id: 'b', scope: 'both', stopStrings: ['【END】'] }),
      makeRule({ id: 'c', scope: 'input', stopStrings: ['xxx'] }),
      makeRule({ id: 'd', scope: 'output', stopStrings: ['', '  '] }),
      makeRule({ id: 'e', scope: 'output', enabled: false, stopStrings: ['disabled'] }),
    ]
    expect(collectStopStrings(rules)).toEqual(['【END】', '<end>'])
  })

  it('markdown 阶段规则不参与流式停止', () => {
    const rules = [makeRule({ id: 'a', scope: 'output', stage: 'markdown', stopStrings: ['x'] })]
    expect(collectStopStrings(rules)).toEqual([])
  })
})

describe('ST 角色级展示层正则适配（parseStRegexLiteral / convertStRegexScript / applyDisplayRegexRules）', () => {
  it('parseStRegexLiteral 正确解包 /pattern/flags 并保留裸正则', () => {
    expect(parseStRegexLiteral('/<tag>([\\s\\S]*?)<\\/tag>/gsi')).toEqual({
      pattern: '<tag>([\\s\\S]*?)<\\/tag>',
      flags: 'gsi',
    })
    expect(parseStRegexLiteral('plain_pattern', 'gi')).toEqual({
      pattern: 'plain_pattern',
      flags: 'gi',
    })
  })

  it('convertStRegexScript 支持数字 placement 与 characterId 绑定', () => {
    const rule = convertStRegexScript(
      {
        scriptName: '悬赏榜',
        findRegex: '/<board>([\\s\\S]*?)<\\/board>/gs',
        replaceString: '```html\n<div>$1</div>\n```',
        placement: [2],
        markdownOnly: true,
        minDepth: 0,
        maxDepth: 3,
      },
      { characterId: 'char-a' },
    )
    expect(rule).toMatchObject({
      name: '悬赏榜',
      pattern: '<board>([\\s\\S]*?)<\\/board>',
      flags: 'gs',
      scope: 'output',
      stage: 'markdown',
      characterId: 'char-a',
      minDepth: 0,
      maxDepth: 3,
    })
  })

  it('filterSaveTimeRegexRules 隔离角色规则并排除展示层 markdown 阶段', () => {
    const rules: RegexRule[] = [
      makeRule({ id: 'g-text', stage: 'text', characterId: undefined }),
      makeRule({ id: 'g-md', stage: 'markdown', characterId: undefined }),
      makeRule({ id: 'c1-text', stage: 'text', characterId: 'c1' }),
      makeRule({ id: 'c1-md', stage: 'markdown', characterId: 'c1' }),
      makeRule({ id: 'c2-text', stage: 'text', characterId: 'c2' }),
    ]
    expect(filterRegexRulesForCharacter(rules, 'c1').map((r) => r.id)).toEqual([
      'g-text',
      'g-md',
      'c1-text',
      'c1-md',
    ])
    expect(filterSaveTimeRegexRules(rules, 'c1').map((r) => r.id)).toEqual(['g-text', 'c1-text'])
  })

  it('resolveDisplayRegexRules 合并持久化规则与 extensions.regex_scripts，且尊重用户禁用态', () => {
    const character = {
      id: 'c1',
      name: '江湖录',
      extensions: {
        regex_scripts: [
          { scriptName: '开场白', findRegex: '【开场】', replaceString: '<div>A</div>', placement: [2], markdownOnly: true },
          { scriptName: '面板B', findRegex: '<b/>', replaceString: '<div>B</div>', placement: [2], markdownOnly: true },
        ],
      },
    }
    const persisted: RegexRule[] = [
      makeRule({ id: 'global-md', scope: 'output', stage: 'markdown', pattern: 'foo', replacement: 'bar' }),
      makeRule({ id: 'disabled-open', characterId: 'c1', enabled: false, scope: 'output', stage: 'markdown', pattern: '【开场】', flags: 'gi', replacement: '<div>A</div>' }),
    ]
    const resolved = resolveDisplayRegexRules(persisted, character)
    expect(resolved.map((r) => r.pattern)).toEqual(['foo', '<b/>'])
  })

  it('applyDisplayRegexRules 支持深度范围、trimStrings、{{match}} 与长模式（>500 字符）', () => {
    const longPattern = `${'(?:a)'.repeat(200)}(hello)`
    const rules: RegexRule[] = [
      makeRule({
        id: 'depth-only',
        scope: 'output',
        stage: 'markdown',
        pattern: 'OLD',
        replacement: 'NEW',
        minDepth: 0,
        maxDepth: 1,
      }),
      makeRule({
        id: 'trim-and-match',
        scope: 'output',
        stage: 'markdown',
        pattern: '\\[X:([^\\]]+)\\]',
        replacement: '<b>{{match}}|$1</b>',
        trimStrings: ['!'],
      }),
      makeRule({
        id: 'long-pat',
        scope: 'output',
        stage: 'markdown',
        pattern: longPattern,
        replacement: 'MATCHED:$1',
      }),
    ]
    expect(applyDisplayRegexRules('OLD', rules, { depth: 0 })).toBe('NEW')
    expect(applyDisplayRegexRules('OLD', rules, { depth: 3 })).toBe('OLD')
    expect(applyDisplayRegexRules('[X:!hi!]', rules, { depth: 0 })).toBe('<b>[X:hi]|hi</b>')
    expect(applyDisplayRegexRules(`${'a'.repeat(200)}hello`, rules, { depth: 0 })).toBe('MATCHED:hello')
  })
})

describe('promptOnly 双轨发送前正则与深度窗口（convertStRegexScript / resolvePromptRegexRules / applyPromptRegexRules）', () => {
  it('convertStRegexScript 将 promptOnly 映射为 stage=prompt 并保留 depth 与 placement', () => {
    const rule = convertStRegexScript(
      {
        scriptName: '清理旧状态栏',
        findRegex: '/<status>[\\s\\S]*?<\\/status>/gs',
        replaceString: '',
        placement: [2],
        promptOnly: true,
        minDepth: 2,
        maxDepth: 20,
      },
      { characterId: 'char-1' },
    )
    expect(rule).toMatchObject({
      name: '清理旧状态栏',
      pattern: '<status>[\\s\\S]*?<\\/status>',
      flags: 'gs',
      replacement: '',
      scope: 'output',
      stage: 'prompt',
      characterId: 'char-1',
      minDepth: 2,
      maxDepth: 20,
    })
  })

  it('filterSaveTimeRegexRules 排除 prompt 阶段，filterContextRegexRules 保留 text + prompt 并排除 markdown', () => {
    const rules: RegexRule[] = [
      makeRule({ id: 'g-text', stage: 'text' }),
      makeRule({ id: 'g-md', stage: 'markdown' }),
      makeRule({ id: 'g-prompt', stage: 'prompt' }),
      makeRule({ id: 'c1-prompt', stage: 'prompt', characterId: 'c1' }),
      makeRule({ id: 'c2-prompt', stage: 'prompt', characterId: 'c2' }),
    ]
    expect(filterSaveTimeRegexRules(rules, 'c1').map((r) => r.id)).toEqual(['g-text'])
    expect(filterContextRegexRules(rules, 'c1').map((r) => r.id)).toEqual(['g-text', 'g-prompt', 'c1-prompt'])
    expect(collectStopStrings([
      makeRule({ id: 'p-stop', scope: 'output', stage: 'prompt', stopStrings: ['STOP'] }),
    ])).toEqual([])
  })

  it('resolvePromptRegexRules 合并全局 + 角色持久化 + 未落盘 extensions.regex_scripts，并尊重禁用态', () => {
    const character = {
      id: 'c1',
      name: '测试角色',
      extensions: {
        regex_scripts: [
          { scriptName: '已禁用规则', findRegex: '<old/>', replaceString: '', placement: [2], promptOnly: true },
          { scriptName: '未落盘规则', findRegex: '<extra/>', replaceString: '', placement: [2], promptOnly: true, minDepth: 1 },
          { scriptName: '展示规则', findRegex: '<ui/>', replaceString: '<div></div>', placement: [2], markdownOnly: true },
        ],
      },
    }
    const persisted: RegexRule[] = [
      makeRule({ id: 'g-prompt', scope: 'output', stage: 'prompt', pattern: '<global/>', replacement: '' }),
      makeRule({ id: 'c1-disabled', characterId: 'c1', enabled: false, scope: 'output', stage: 'prompt', pattern: '<old/>', flags: 'gi', replacement: '' }),
    ]
    const resolved = resolvePromptRegexRules(persisted, character)
    expect(resolved.map((r) => r.pattern)).toEqual(['<global/>', '<extra/>'])
    expect(resolved[1].minDepth).toBe(1)
  })

  it('applyPromptRegexRules 按 scope、深度窗口（minDepth/maxDepth）、trimStrings 与 {{match}} 精确过滤', () => {
    const rules: RegexRule[] = [
      makeRule({
        id: 'strip-old-status',
        scope: 'output',
        stage: 'prompt',
        pattern: '<status>[\\s\\S]*?<\\/status>',
        replacement: '',
        flags: 'g',
        minDepth: 2,
      }),
      makeRule({
        id: 'rewrite-recent-input',
        scope: 'input',
        stage: 'prompt',
        pattern: '\\[OOC:([^\\]]+)\\]',
        replacement: '({{match}}->$1)',
        flags: 'g',
        trimStrings: ['*'],
        minDepth: 0,
        maxDepth: 1,
      }),
    ]
    // depth 0 / 1 的 assistant 消息保留 <status>
    expect(applyPromptRegexRules('正文<status>HP:100</status>', rules, 'output', { depth: 0 })).toBe('正文<status>HP:100</status>')
    expect(applyPromptRegexRules('正文<status>HP:100</status>', rules, 'output', { depth: 1 })).toBe('正文<status>HP:100</status>')
    // depth >= 2 的 assistant 消息剥离 <status>
    expect(applyPromptRegexRules('正文<status>HP:100</status>', rules, 'output', { depth: 2 })).toBe('正文')
    // input scope 仅对 depth 0..1 生效且支持 trimStrings + {{match}}
    expect(applyPromptRegexRules('你好 [OOC:*加快节奏*]', rules, 'input', { depth: 0 })).toBe('你好 ([OOC:加快节奏]->加快节奏)')
    expect(applyPromptRegexRules('你好 [OOC:*加快节奏*]', rules, 'input', { depth: 3 })).toBe('你好 [OOC:*加快节奏*]')
    // output 规则不作用于 input
    expect(applyPromptRegexRules('用户输入<status>x</status>', rules, 'input', { depth: 5 })).toBe('用户输入<status>x</status>')
  })
})
