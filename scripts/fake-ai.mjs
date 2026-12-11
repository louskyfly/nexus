import http from 'node:http';

http
  .createServer((request, response) => {
    if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
      response.writeHead(404).end();
      return;
    }
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      const payload = JSON.parse(body);
      console.log('fake-ai: model=%s chips=%d', payload.model, payload.messages?.length ?? 0);
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify({
          choices: [
            {
              message: {
                role: 'assistant',
                content:
                  'D’après les extraits fournis, la facture EDF de septembre 2025 est référencée dans le document [1]. Le montant indiqué est de 87,42 EUR.',
              },
            },
          ],
        }),
      );
    });
  })
  .listen(9999, '127.0.0.1', () => console.log('fake-ai prêt sur 9999'));
