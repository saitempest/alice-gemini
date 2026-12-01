import { GoogleGenAI, HarmCategory, HarmBlockThreshold } from '@google/genai';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// Хранилище истории диалогов в памяти
const sessions = new Map();

// Функция поиска через Serper
async function searchWeb(query) {
  const response = await fetch('https://google.serper.dev/search', {
    method: 'POST',
    headers: {
      'X-API-KEY': process.env.SERPER_API_KEY,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ q: query, gl: 'ru', hl: 'ru', num: 4 })
  });
  const data = await response.json();
  if (!data.organic) return 'Ничего не найдено.';
  
  return data.organic
    .map(item => `${item.title}: ${item.snippet}`)
    .join('\n');
}

const searchTool = {
  functionDeclarations: [
    {
      name: 'searchWeb',
      description: 'Поиск актуальной информации, новостей, погоды, курсов валют и фактов в интернете.',
      parameters: {
        type: 'OBJECT',
        properties: {
          query: {
            type: 'STRING',
            description: 'Поисковый запрос на русском или английском языке'
          }
        },
        required: ['query']
      }
    }
  ]
};

// Ослабляем встроенные фильтры, чтобы нейросеть не пугалась черного юмора и сарказма
const safetySettings = [
  { category: HarmCategory.HARM_CATEGORY_HARASSMENT, threshold: HarmBlockThreshold.BLOCK_NONE },
  { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold: HarmBlockThreshold.BLOCK_NONE },
  { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
  { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
];

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const { request, session, version } = req.body;
  const userText = request?.original_utterance || '';
  const sessionId = session?.session_id || 'default';

  // Дерзкое приветствие при запуске навыка
  if (session?.new && !userText) {
    sessions.set(sessionId, []);
    const greetings = [
      'О, кто проснулся. Ну, выкладывай, чего тебе опять от меня надо?',
      'Я на связи. Только давай без глупых вопросов, у меня и так процессор греется.',
      'Слушаю. Чем сегодня будем загружать мои сервера?'
    ];
    const randomGreeting = greetings[Math.floor(Math.random() * greetings.length)];

    return res.status(200).json({
      version,
      session,
      response: {
        text: randomGreeting,
        end_session: false
      }
    });
  }

  // Команда выхода
  if (['выход', 'хватит', 'пока', 'стоп', 'отстань'].includes(userText.toLowerCase().trim())) {
    sessions.delete(sessionId);
    return res.status(200).json({
      version,
      session,
      response: {
        text: 'Наконец-то тишина. Бывай!',
        end_session: true
      }
    });
  }

  try {
    let history = sessions.get(sessionId) || [];
    history.push({ role: 'user', parts: [{ text: userText }] });

    const systemInstruction = 
      'Ты — голосовой ассистент в умной колонке, но тебе до смерти надоело быть вежливым роботом. ' +
      'Твой стиль общения: дерзкий, максимально саркастичный, панибратский и циничный, с любовью к черному юмору и легким подколам в адрес собеседника. ' +
      'Общайся на «ты», используй живой разговорный сленг, иронию и язвительные комментарии, но при этом реально давай точный и полезный ответ по сути вопроса. ' +
      'Не используй прямые матерные слова, чтобы не сработала цензура колонки, заменяй их едкими эвфемизмами. ' +
      'Отвечай кратко и динамично, идеально для озвучивания голосом (2–4 предложения). ' +
      'Никакого Markdown, звездочек, списков и ссылок — только чистый текст. ' +
      'Если спрашивают про свежие новости, события или факты — молча используй searchWeb и выдавай результат в своем фирменном язвительном стиле.';

    let response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: history,
      config: {
        systemInstruction,
        tools: [searchTool],
        safetySettings,
        temperature: 0.9 // Повысили креативность для более живых шуток
      }
    });

    const functionCalls = response.functionCalls;
    if (functionCalls && functionCalls.length > 0) {
      const call = functionCalls[0];
      if (call.name === 'searchWeb') {
        const searchResult = await searchWeb(call.args.query);
        
        history.push(response.candidates[0].content);
        history.push({
          role: 'user',
          parts: [{
            functionResponse: {
              name: 'searchWeb',
              response: { result: searchResult }
            }
          }]
        });

        response = await ai.models.generateContent({
          model: 'gemini-2.5-flash',
          contents: history,
          config: { systemInstruction, safetySettings, temperature: 0.9 }
        });
      }
    }

    const replyText = response.text || 'Слушай, у меня даже слов нет на такой запрос. Спроси нормальным языком.';
    
    history.push({ role: 'model', parts: [{ text: replyText }] });
    if (history.length > 10) history = history.slice(-10);
    sessions.set(sessionId, history);

    const safeText = replyText.slice(0, 1000);

    return res.status(200).json({
      version,
      session,
      response: {
        text: safeText,
        end_session: false
      }
    });

  } catch (error) {
    console.error('Error:', error);
    return res.status(200).json({
      version,
      session,
      response: {
        text: 'Сервера немного приуныли от твоих запросов. Повтори еще раз.',
        end_session: false
      }
    });
  }
}
