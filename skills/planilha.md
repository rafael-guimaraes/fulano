---
name: Planilha
description: Criar planilha Excel, tabela de gastos, orçamento, controle ou lista com cálculos
tools: true
---
Crie o arquivo .xlsx com create_document. O conteúdo é CSV: a primeira linha tem os nomes das colunas.
1. Uma linha `# Nome` começa uma nova aba.
2. Use fórmulas para tudo que é calculado, em inglês e com vírgula, como =B2*C2 e =SUM(D2:D10). A linha 1 é o cabeçalho, então os dados começam na linha 2.
3. Escreva números sem R$ e com ponto decimal, como 1250.50. Datas no formato 2026-12-31. Textos com vírgula vão entre aspas.
4. Confira se cada fórmula aponta para a linha certa antes de criar.
5. Se os dados vierem de um arquivo, leia o arquivo antes. Nunca invente valores: use exemplos só se a pessoa pedir um modelo, e avise.
