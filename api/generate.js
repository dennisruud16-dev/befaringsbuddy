const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Kun POST støttes' });
  }

  if (!GEMINI_API_KEY) {
    return res.status(500).json({ error: 'GEMINI_API_KEY er ikke konfigurert' });
  }

  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const audioBuffer = Buffer.concat(chunks);

    if (!audioBuffer.length) {
      return res.status(400).json({ error: 'Lydopptaket er tomt' });
    }

    const contentType = req.headers['content-type'] || 'audio/webm';
    const mimeType = contentType.split(';')[0].trim();
    const supportedMimeType = ['audio/webm', 'audio/mpeg', 'audio/mp4', 'audio/wav'].includes(mimeType)
      ? mimeType
      : 'audio/webm';
    const audioBase64 = audioBuffer.toString('base64');

    const prompt = `Du er BefaringsBuddy – en erfaren norsk byggfaglig assistent som skriver tilbud.
Transkriber lydopptaket fra en befaring, og lag deretter et komplett, sendeklart tilbud på norsk.

Regler:
- Utsteder: [Firmanavn] (bruk denne plassholderen, aldri BefaringsBuddy)
- Struktur: tittel, kunde/dato, oversikt over arbeid, nummererte poster med beskrivelse og pris ([kr]-plassholder der opplysning mangler), estimert tidsbruk, hva som er inkludert/ikke inkludert, betalingsbetingelser (50% ved oppstart), gyldighet 30 dager
- VIKTIG: ETHVERT konkret arbeid som nevnes i opptaket (dører, vinduer, reparasjoner eller annet) MÅ ha sin egen post eller tydelig merknad. Glem ingenting som er sagt – gjennomgå transkripsjonen post for post før du skriver tilbudet.
- TVEVEKONTROLL: Gå gjennom transkripsjonen setning for setning før du skriver tilbudet. Lag internt en liste over hvert arbeid, materiale, mål og kundeønske. Kontroller deretter at hvert punkt finnes i tilbudet som egen post, alternativ eller merknad.
- Kontroller spesielt avvik, lekkasjer, skader, dusjkabinett, gulvvarme, farger, dører, vinduer og alle materialer.
- Hvis en detalj er tvetydig, ta den med som [merknad: avklar]. Dropping av en nevnt detalj er den verste feilen; usikkerhet skal løses med merknad, aldri ved utelatelse.
- USIKRE ORD: Når transkripsjonen inneholder uklare eller feiltolkede ord, skal du ikke gjette. Bruk [merknad: avklar – hørte muligens X eller Y]. Dette gjelder også homofone forvekslinger som «badekar»/«dusjkabinett».
- Bruk konteksten i opptaket til å vurdere hva som er mest sannsynlig, men behold likevel [merknad: avklar] slik at håndverkeren tar den endelige avgjørelsen.
- Skriv profesjonelt, klart språk som en seriøs norsk håndverksbedrift
- Plukk opp alle mål, materialer, ønsker og bekymringer som nevnes
- Foreslå alternativer der samtalen tyder på usikkerhet, men la konkrete arbeider være faste poster
- Usikkerheter, som skjulte skader, skal nevnes som merknad uten å love for mye
- Ved usikkerhet om priser: bruk [kr]-plassholder håndverkeren fyller inn
- Ignorer small talk, men behold alle fagrelevante observasjoner

Svar i nøyaktig dette formatet:
TRANSKRIPSJON:
[full transkripsjon på norsk]
---TILBUD---
[det komplette tilbudet]
Ikke skriv kommentarer utenfor dette formatet.`;

    const requestBody = JSON.stringify({
      contents: [{
        parts: [
          { text: prompt },
          { inline_data: { mime_type: supportedMimeType, data: audioBase64 } }
        ]
      }]
    });
    let response;
    for (let attempt = 0; attempt < 3; attempt++) {
      response = await fetch(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': GEMINI_API_KEY
          },
          body: requestBody
        }
      );
      if (response.ok || ![429, 503].includes(response.status) || attempt === 2) break;
      await new Promise(resolve => setTimeout(resolve, 800 * (attempt + 1)));
    }

    if (!response.ok) {
      const errorText = await response.text();
      console.error('Gemini-feil:', errorText);
      return res.status(502).json({ error: 'Kunne ikke generere tilbudet akkurat nå' });
    }

    const data = await response.json();
    const generatedText = data.candidates?.[0]?.content?.parts
      ?.map(part => part.text || '')
      .join('')
      .trim();

    if (!generatedText) {
      return res.status(502).json({ error: 'Gemini returnerte ikke et tilbud' });
    }

    const [transcriptSection, offerSection] = generatedText.split('---TILBUD---');
    const transcript = (transcriptSection || '').replace(/^TRANSKRIPSJON:\s*/i, '').trim();
    const offerText = (offerSection || generatedText).replace(/\*\*/g, '').trim();

    return res.status(200).json({ offer: offerText, transcript });
  } catch (err) {
    console.error('API-feil:', err);
    return res.status(500).json({ error: 'Intern feil ved generering av tilbud' });
  }
}
