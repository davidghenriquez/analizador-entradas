# Analizador de Entradas

## Regla principal: aislamiento total
Este proyecto es independiente. Nada, por pequeño que sea, se comparte con otros proyectos del usuario:
- Ni cuenta de Cloudflare, Workers, KV, cron, dominio, correo remitente o claves.
- Ni código, carpetas, configuración, tareas programadas o notas.
- Trabaja siempre en esta carpeta y en su propio repositorio.
- Antes de desplegar, comprueba con `wrangler whoami` que la cuenta es la propia de este proyecto. Si no existe, para y pregunta.
- Si algo solo se puede hacer con un recurso de otro proyecto, no lo hagas: pregunta antes.
