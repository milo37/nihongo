// #1368 mock: listening questions taken from content/question-imports
// (n5/n3 listening v1). The audio is the mock's silent file of the same length.
import type { ListeningScript } from '@nihongo/contracts/question/listening'
import {
  createOriginalQuestion,
  type OriginalQuestionSeed
} from '@mocks/data/questions/createQuestion'

type ListeningSeed = Omit<OriginalQuestionSeed, 'subject'> & {
  audioKey: string
  durationMs: number
  script: ListeningScript
}

const SEEDS: ListeningSeed[] = [
  {
    id: 'n5-listening-01',
    level: 'N5',
    questionType: 'QUICK_RESPONSE',
    questionText: '',
    options: [
      'いいえ、すわりません。',
      'はい、どうぞ。',
      'はい、すわって います。'
    ],
    correctIndex: 1,
    explanationKo:
      '핵심: 「すわっても いいですか」\n앉아도 되는지 허락을 묻는 말이라 「はい、どうぞ」가 맞습니다. 「いいえ、すわりません」은 내가 앉지 않겠다는 말, 「はい、すわって います」는 지금 앉아 있다는 말이라 질문과 맞지 않습니다.',
    explanationJa:
      'ポイント：「すわっても いいですか」\nすわって いいか きいて いるので、「はい、どうぞ」です。「いいえ、すわりません」は じぶんが すわらない、「はい、すわって います」は いま すわって いると いう いみで、こたえに なりません。',
    difficulty: 'EASY',
    tags: ['즉시 응답'],
    audioKey:
      '8d6dac9f5749c5dbe5a1774401c342915520a705c91f949077551b1c3f5c2656',
    durationMs: 9900,
    script: [
      {
        speaker: 'F',
        text: 'すみません、この いすに すわっても いいですか。'
      }
    ]
  },
  {
    id: 'n5-listening-02',
    level: 'N5',
    questionType: 'QUICK_RESPONSE',
    questionText: '',
    options: ['こんばんは。', 'おやすみなさい。', 'おはよう ございます。'],
    correctIndex: 2,
    explanationKo:
      '핵심: 「おはよう ございます」\n아침 인사라 똑같이 「おはよう ございます」로 답합니다.',
    explanationJa:
      'ポイント：「おはよう ございます」\nあさの あいさつなので、おなじ ことばで こたえます。',
    difficulty: 'EASY',
    tags: ['즉시 응답'],
    audioKey:
      '5faa78fa7e8c2a85164b0c91ca91ab30547f82deec9336171675a9dccb5fe61f',
    durationMs: 6480,
    script: [
      {
        speaker: 'M',
        text: 'おはよう ございます。'
      }
    ]
  },
  {
    id: 'n5-listening-03',
    level: 'N5',
    questionType: 'QUICK_RESPONSE',
    questionText: '',
    options: [
      'あおい かさです。',
      'きのう かいました。',
      'わたしの かさです。'
    ],
    correctIndex: 2,
    explanationKo:
      '핵심: 「だれの かさですか」\n누구의 우산인지 묻고 있어 「제 우산입니다」가 맞습니다.',
    explanationJa:
      'ポイント：「だれの かさですか」\nだれの ものか きいて いるので、「わたしの」です。',
    difficulty: 'EASY',
    tags: ['즉시 응답'],
    audioKey:
      '5cc423fd5c3c2bef2f1c7418ddaddfbb3758f112202e7ff771b687c6d11ed804',
    durationMs: 7740,
    script: [
      {
        speaker: 'F',
        text: 'これは だれの かさですか。'
      }
    ]
  },
  {
    id: 'n3-listening-04',
    level: 'N3',
    questionType: 'QUICK_RESPONSE',
    questionText: '',
    options: [
      '駅は大きいですよ。',
      '電車で来ました。',
      '歩いて十分ぐらいですよ。'
    ],
    correctIndex: 2,
    explanationKo:
      '핵심: 「駅までどのくらいかかりますか」\n역까지 걸리는 시간을 묻는 말이라 「걸어서 10분쯤」이 맞습니다. 역의 크기나 타고 온 방법을 물은 것이 아닙니다.',
    explanationJa:
      'ポイント：「駅までどのくらいかかりますか」\nかかる時間を聞いているので、「歩いて十分ぐらい」です。',
    difficulty: 'EASY',
    tags: ['즉시 응답'],
    audioKey:
      '3ab78ea5dcd0a2650340945551b30cdb62de5632c04d3c508a18ece07200c7a1',
    durationMs: 9000,
    script: [
      {
        speaker: 'M',
        text: 'すみません、駅までどのくらいかかりますか。'
      }
    ]
  },
  {
    id: 'n3-listening-05',
    level: 'N3',
    questionType: 'POINT_COMPREHENSION',
    questionText: '男の人はどうして引っ越すことにしましたか。',
    options: [
      '家賃が高くなったから',
      '今のアパートが駅から遠いから',
      '夜、となりの音で眠れないから',
      '公園の近くに住みたいから'
    ],
    correctIndex: 2,
    explanationKo:
      '핵심: 「となりの部屋の人が、夜遅くまでギターを弾いてて」「もう夜、ぜんぜん眠れないんだ」\n옆집 기타 소리로 잠을 못 자서 이사합니다. 집세는 그대로이고, 지금 집은 역에서 가깝습니다. 공원은 새 집 이야기일 뿐 이사 이유가 아닙니다.',
    explanationJa:
      'ポイント：「となりの部屋の人が、夜遅くまでギターを弾いてて」「もう夜、ぜんぜん眠れないんだ」\nとなりの音で眠れないのが理由です。家賃はそのままで、今のアパートは駅から近いです。公園は新しい家の話で、引っ越しの理由ではありません。',
    difficulty: 'NORMAL',
    tags: ['포인트 이해'],
    audioKey:
      '8e08469c08184b04450771942c03df0d8521b87de21f2f5c8002af9b155ba6a7',
    durationMs: 55620,
    script: [
      {
        speaker: 'N',
        text: '男の人と女の人が話しています。男の人はどうして引っ越すことにしましたか。'
      },
      {
        speaker: 'F',
        text: '田村さん、来月引っ越すんだって？'
      },
      {
        speaker: 'M',
        text: 'うん。今のアパート、駅から近くて便利なんだけどね。'
      },
      {
        speaker: 'F',
        text: 'じゃあ、家賃が上がったとか？'
      },
      {
        speaker: 'M',
        text: 'いや、家賃はそのまま。実はさ、となりの部屋の人が、夜遅くまでギターを弾いてて……。'
      },
      {
        speaker: 'F',
        text: 'え、それはつらいね。管理人さんには言った？'
      },
      {
        speaker: 'M',
        text: '言ったよ。でも、あんまり変わらなくて。もう夜、ぜんぜん眠れないんだ。'
      },
      {
        speaker: 'F',
        text: 'そうなんだ。新しいところは静か？'
      },
      {
        speaker: 'M',
        text: 'うん。駅からはちょっと遠くなるけど、まわりが公園だから、静かだと思う。'
      },
      {
        speaker: 'N',
        text: '男の人はどうして引っ越すことにしましたか。'
      }
    ]
  },
  {
    id: 'n3-listening-06',
    level: 'N3',
    questionType: 'POINT_COMPREHENSION',
    questionText: '女の人はどうして朝早く起きるようになりましたか。',
    options: [
      'ジョギングをするため',
      '健康のため',
      '仕事が朝早く始まるため',
      '試験の勉強をするため'
    ],
    correctIndex: 3,
    explanationKo:
      '핵심: 「来年の春に資格の試験を受けることにしたんだ」\n밤에는 피곤해서 자격 시험 공부를 아침에 하려고 일찍 일어납니다. 운동은 안 한다고 했습니다.',
    explanationJa:
      'ポイント：「来年の春に資格の試験を受けることにしたんだ」\n試験の勉強をするためです。運動はしていないと言っています。',
    difficulty: 'NORMAL',
    tags: ['포인트 이해'],
    audioKey:
      '5249ef14776cadc58d791288af21e84828b99c033653f9d3f3134acc3b6a72fb',
    durationMs: 48600,
    script: [
      {
        speaker: 'N',
        text: '女の人と男の人が話しています。女の人はどうして朝早く起きるようになりましたか。'
      },
      {
        speaker: 'M',
        text: '最近、毎朝五時に起きてるんだって？すごいね。'
      },
      {
        speaker: 'F',
        text: 'うん。最初はつらかったけど、もう慣れたよ。'
      },
      {
        speaker: 'M',
        text: '健康のため？朝のジョギングとか？'
      },
      {
        speaker: 'F',
        text: 'ううん、運動はしてないの。実は、来年の春に資格の試験を受けることにしたんだ。夜は仕事で疲れてて、本を開いてもすぐ眠くなっちゃうから。'
      },
      {
        speaker: 'M',
        text: 'ああ、それで朝に。'
      },
      {
        speaker: 'F',
        text: 'そう。朝なら頭もすっきりしてるし、電話もかかってこないから、集中できるの。'
      },
      {
        speaker: 'N',
        text: '女の人はどうして朝早く起きるようになりましたか。'
      }
    ]
  },
  {
    id: 'n3-listening-07',
    level: 'N3',
    questionType: 'SUMMARY_COMPREHENSION',
    questionText: '女の人は何について話していますか。',
    options: [
      '冬に汗をかく方法',
      '朝ご飯を食べる大切さ',
      '水をこまめに飲むこと',
      '冷たい水の体への悪さ'
    ],
    correctIndex: 2,
    explanationKo:
      '핵심: 「のどが渇く前に、少しずつ、こまめに飲むことが大切です」\n목이 마르기 전에 물을 조금씩 자주 마시자는 이야기입니다. 겨울에 땀을 안 흘린다는 것은 이유이고, 아침밥 이야기는 없습니다.',
    explanationJa:
      'ポイント：「のどが渇く前に、少しずつ、こまめに飲むことが大切です」\n水をこまめに飲むことの話です。冬は汗をかかないというのは理由です。',
    difficulty: 'NORMAL',
    tags: ['개요 이해'],
    audioKey:
      'e681c32925d82e0695c21bcf5b03358de7454b69d41c85211b13d236dc38886a',
    durationMs: 44820,
    script: [
      {
        speaker: 'N',
        text: 'ラジオで、女の人が話しています。'
      },
      {
        speaker: 'F',
        text: '皆さんは、毎日水をどのくらい飲んでいますか。のどが渇いたときだけ飲む、という人も多いと思います。でも、のどが渇いたと感じたときには、体の中の水はもう足りなくなっているそうです。特に、冬は汗をかかないので、水を飲むのを忘れがちです。のどが渇く前に、少しずつ、こまめに飲むことが大切です。朝起きたときに、コップ一杯の水を飲むことから始めてみてはどうでしょうか。'
      },
      {
        speaker: 'N',
        text: '女の人は何について話していますか。'
      }
    ]
  }
]

export const listeningQuestions = SEEDS.map(
  ({ audioKey: _key, durationMs: _ms, script: _script, ...seed }) =>
    createOriginalQuestion({ ...seed, subject: 'LISTENING' })
)

const AUDIO = new Map(
  SEEDS.map((seed) => [
    seed.id,
    { key: seed.audioKey, durationMs: seed.durationMs }
  ])
)
const DURATION_BY_KEY = new Map(
  SEEDS.map((seed) => [seed.audioKey, seed.durationMs])
)

/** The dialogue audio of a mock listening question, by question id. */
export const mockListeningAudio = (
  questionId: string
): { key: string; durationMs: number } | null => AUDIO.get(questionId) ?? null

const SCRIPT = new Map(SEEDS.map((seed) => [seed.id, seed.script]))

/** The dialogue of a mock listening question, by question id. */
export const mockListeningScript = (
  questionId: string
): ListeningScript | null => SCRIPT.get(questionId) ?? null

/** The length of a mock listening file, by its key. */
export const mockListeningDurationMs = (key: string): number | null =>
  DURATION_BY_KEY.get(key) ?? null

/** As the API: a question without text previews its first script line. */
export const mockPreviewText = (question: {
  id: string
  questionText: string
}): string =>
  question.questionText || (SCRIPT.get(question.id)?.[0]?.text ?? '')
