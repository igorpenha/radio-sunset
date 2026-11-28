# Radio Sunset: Icecast no PC e deploy na Vercel

## Solução escolhida: Caddy como proxy HTTPS

O Caddy mantém o domínio DuckDNS existente e obtém/renova certificados HTTPS automaticamente. Um Cloudflare Tunnel com hostname fixo exigiria que o domínio estivesse sob gerenciamento DNS da Cloudflare; o quick tunnel gratuito usa um hostname temporário. Como `radiosunset.duckdns.org` pertence ao DuckDNS, Caddy é a opção adequada sem migrar o DNS.

## 1. Manter Icecast ativo

- Mantenha o Icecast rodando no PC na porta `8000`. Para a instalação atual via WSL, inicie `.\start-icecast-proxy.ps1` no PowerShell. Alternativamente, rode o Icecast diretamente nessa porta.
- Confirme localmente que o endpoint responde: `curl.exe http://127.0.0.1:8000/status-json.xsl`.
- Mantenha `radiosunset.duckdns.org` atualizado para o IP público atual da conexão. Se o IP for dinâmico, deixe um cliente de atualização do DuckDNS rodando no PC/rede.

## 2. Instalar e configurar Caddy no Windows

1. Baixe o binário Windows do Caddy em [caddyserver.com/download](https://caddyserver.com/download) e coloque `caddy.exe` em uma pasta permanente, por exemplo `C:\caddy`.
2. Crie `C:\caddy\Caddyfile` com:

   ```caddyfile
   radiosunset.duckdns.org {
       @preflight method OPTIONS

       header {
           Access-Control-Allow-Origin "https://radio-sunset.vercel.app"
           Access-Control-Allow-Methods "GET, HEAD, OPTIONS"
           Access-Control-Allow-Headers "Origin, Accept, Content-Type, Range"
           Access-Control-Expose-Headers "Content-Length, Content-Range, Accept-Ranges"
           Vary "Origin"
       }

       respond @preflight "" 204

       reverse_proxy 127.0.0.1:8000 {
           flush_interval -1
       }
   }
   ```

3. Permita o tráfego de entrada TCP nas portas `443` (HTTPS) e `80` (validação ACME/redirecionamento HTTP) no Firewall do Windows e execute Caddy em um PowerShell como administrador:

   ```powershell
   cd C:\caddy
   .\caddy.exe run --config .\Caddyfile --adapter caddyfile
   ```

   Mantenha essa janela/processo e o Icecast ativos. Caddy solicitará e renovará o certificado TLS automaticamente.

4. Verifique a partir de uma rede externa que `https://radiosunset.duckdns.org/status-json.xsl` responde e inclui `Access-Control-Allow-Origin: https://radio-sunset.vercel.app`. Teste também `https://radiosunset.duckdns.org/stream.mp3` com um cliente de áudio.

> **Atenção à conectividade:** a operadora liberar uma porta não garante, por si só, que a conexão chegue ao PC. Para HTTPS público, o DNS precisa resolver para o IP público correto e as portas 80/443 precisam ser alcançáveis externamente e encaminhadas até este PC quando houver NAT/roteador. Se isso não estiver disponível, será necessário usar um túnel com hostname fixo em um domínio gerenciado pela Cloudflare.

## 3. Publicar as URLs HTTPS na Vercel

O app usa `https://radiosunset.duckdns.org/stream.mp3` e `https://radiosunset.duckdns.org/status-json.xsl`, com CORS restrito à origem da Vercel. Após qualquer alteração em `src/config/radioConfig.js`, gere o build e publique novamente:

```powershell
npm run build
vercel --prod
```

O PC, o Icecast e o Caddy precisam permanecer ligados para que o stream esteja disponível.
