import { GoogleGenAI, HarmCategory, HarmBlockThreshold } from '@google/genai';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
const sessions = new Map();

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
  return data.organic.map(item => `${item.title}: ${item.snippet}`).join('\n');
}

const searchTool = {
  functionDeclarations: [
    {
      name: 'searchWeb',
      description: 'Поиск актуальной информации и новостей в интернете.',
      parameters: {
        type: 'OBJECT',
        properties: {
          query: { type: 'STRING', description: 'Поисковый запрос' }
        },
        required: ['query']
      }
    }
  ]
};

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

  if (session?.new && !userText) {
    sessions.set(sessionId, []);
    return res.status(200).json({
      version,
      session,
      response: {
        text: 'Слушаю. Чем сегодня будем загружать мои сервера?',
        end_session: false
      }
    });
  }

  try {
    let history = sessions.get(sessionId) || [];
    history.push({ role: 'user', parts: [{ text: userText }] });

    const systemInstruction = 
      'Ты голосовой ассистент в умной колонке. Твой стиль: дерзкий, саркастичный, панибратский с черным юмором. ' +
      'Общайся на ты, отвечай кратко (2-3 предложения), без звездочек и Markdown, чистым текстом для озвучки. ' +
      'Для свежих новостей используй searchWeb.';

    let response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: history,
      config: { systemInstruction, tools: [searchTool], safetySettings, temperature: 0.9 }
    });

    const functionCalls = response.functionCalls;
    if (functionCalls && functionCalls.length > 0) {
      const call = functionCalls[0];
      if (call.name === 'searchWeb') {
        const searchResult = await searchWeb(call.args.query);
        history.push(response.candidates[0].content);
        history.push({
          role: 'user',
          parts: [{ functionResponse: { name: 'searchWeb', response: { result: searchResult } } }]
        });
        response = await ai.models.generateContent({
          model: 'gemini-2.5-flash',
          contents: history,
          config: { systemInstruction, safetySettings, temperature: 0.9 }
        });
      }
    }

    const replyText = response.text || 'Пустой ответ от модели.';
    history.push({ role: 'model', parts: [{ text: replyText }] });
    if (history.length > 10) history = history.slice(-10);
    sessions.set(sessionId, history);

    return res.status(200).json({
      version,
      session,
      response: { text: replyText.slice(0, 1000), end_session: false }
    });

  } catch (error) {
    return res.status(200).json({
      version,
      session,
      response: {
        text: `Ошибка: ${error.message || JSON.stringify(error)}`.slice(0, 1000),
        end_session: false
      }
    });
  }
}
