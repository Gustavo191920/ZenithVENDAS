const axios = require('axios');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { EmbedBuilder } = require('discord.js');
const { obterEmoji } = require('../Handler/EmojiFunctions');
const { GenerateToken } = require('./Payments/EfiBank');

async function ChecarPagamentoEfi(txid, interaction, valor, saldoComBonus, client) {
    const efiConfig = client.db.General.get('ConfigGeral.EfiBank');
    if (!efiConfig || !efiConfig.status || !efiConfig.Licenses) return;

    const token = await GenerateToken(null, null, null, client);
    if (!token) {
        console.error('[EFI] Não foi possível obter o token para verificação.');
        return;
    }

    const certificadoPath = path.join(process.cwd(), 'DataBaseJson', efiConfig.Licenses.certificado);
    const certificado = fs.readFileSync(certificadoPath);
    const agent = new https.Agent({ pfx: certificado, passphrase: '' });

    const checagem = setInterval(async () => {
        try {
            const response = await axios.get(`https://pix.api.efipay.com.br/v2/cob/${txid}`, {
                headers: { 'Authorization': `Bearer ${token}` },
                httpsAgent: agent
            });

            if (response.data && response.data.status === 'CONCLUIDA') {
                clearInterval(checagem);

                const saldoAnterior = client.db.PagamentosSaldos.get(`${interaction.user.id}.SaldoAccount`) || 0;
                const novoSaldo = Number(saldoAnterior) + Number(saldoComBonus);
                client.db.PagamentosSaldos.set(`${interaction.user.id}.SaldoAccount`, novoSaldo);
                client.db.PagamentosSaldos.push(`${interaction.user.id}.IDCompras`, { ID: txid, Valor: Number(saldoComBonus) });

                const embed = new EmbedBuilder()
                    .setColor("Green")
                    .setTitle("✅ Pagamento Aprovado!")
                    .setDescription(`${obterEmoji(8)} | Saldo adicionado com sucesso!`)
                    .addFields(
                        { name: "Saldo Anterior", value: `${Number(saldoAnterior).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`, inline: true },
                        { name: "Valor Adicionado", value: `+ ${Number(saldoComBonus).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`, inline: true },
                        { name: "Saldo Atual", value: `${Number(novoSaldo).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`, inline: true },
                        { name: "ID da Transação", value: `\`${txid}\`` }
                    );

                await interaction.editReply({ content: '', embeds: [embed], components: [] });
            }
        } catch (error) {
            if (error.response && error.response.status !== 404) {
                console.error('[EFI Checagem] Erro:', error.response.data);
                clearInterval(checagem);
            }
        }
    }, 7000);

    setTimeout(() => {
        clearInterval(checagem);
    }, 10 * 60 * 1000);
}


module.exports = {
    ChecarPagamentoEfi,
};