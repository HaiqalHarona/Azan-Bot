import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MessageFlags } from 'discord.js';
import shahadaCommand, { buildShahadaEmbed } from '../src/commands/utility/shahada.js';
import { SHAHADA_SOURCE_URL, getShahadaGuide } from '../src/services/shahada.service.js';

describe('Shahada service & /shahada command', () => {
  it('returns the complete scraped guide referencing allahsword.com', () => {
    const guide = getShahadaGuide();

    assert.equal(guide.sourceUrl, 'https://www.allahsword.com/convert-to-islam.html');
    assert.equal(SHAHADA_SOURCE_URL, 'https://www.allahsword.com/convert-to-islam.html');
    assert.equal(guide.steps.length, 4);
    assert.match(guide.shahada.arabicTransliteration, /Ash-hadu an la ilaha illa Allah/);
    assert.match(
      guide.shahada.englishMeaning,
      /I bear witness that there is no god worthy of worship except Allah/,
    );
    assert.equal(guide.faq.length, 4);
    assert.equal(guide.commonConcerns.length, 4);
    assert.ok(guide.afterConverting.links.length >= 6);
    assert.ok(guide.learningPath.length >= 6);
  });

  it('builds an embed within Discord limits containing all steps and the source URL', () => {
    const embedJson = buildShahadaEmbed().toJSON();

    assert.equal(embedJson.url, SHAHADA_SOURCE_URL);
    assert.ok(embedJson.title && embedJson.title.length <= 256);
    assert.ok(embedJson.description && embedJson.description.length <= 4096);
    assert.ok(embedJson.footer?.text && embedJson.footer.text.length <= 2048);
    assert.ok(Array.isArray(embedJson.fields) && embedJson.fields.length <= 25);

    assert.ok(embedJson.description.includes(SHAHADA_SOURCE_URL));
    assert.ok(embedJson.footer.text.includes(SHAHADA_SOURCE_URL));

    let totalChars =
      embedJson.title.length + embedJson.description.length + embedJson.footer.text.length;

    for (const field of embedJson.fields) {
      assert.ok(field.name.length > 0 && field.name.length <= 256);
      assert.ok(field.value.length > 0 && field.value.length <= 1024);
      totalChars += field.name.length + field.value.length;
    }

    assert.ok(totalChars <= 6000, `Embed total chars ${totalChars} exceeded 6000`);

    const serialized = JSON.stringify(embedJson);
    assert.match(serialized, /Understand the basic belief/);
    assert.match(serialized, /Believe sincerely in your heart/);
    assert.match(serialized, /Say the Shahada/);
    assert.match(serialized, /Begin gently and gradually/);
    assert.ok(serialized.includes(SHAHADA_SOURCE_URL));
  });

  it('replies ephemerally with the step-by-step embed when /shahada is executed', async () => {
    let replyPayload = null;
    const interaction = {
      async reply(payload) {
        replyPayload = payload;
      },
    };

    await shahadaCommand.execute(interaction);

    assert.ok(replyPayload);
    assert.equal(replyPayload.flags, MessageFlags.Ephemeral);
    assert.equal(replyPayload.embeds.length, 1);

    const embedJson = replyPayload.embeds[0].toJSON();
    assert.equal(embedJson.url, SHAHADA_SOURCE_URL);
    assert.match(embedJson.footer.text, /allahsword\.com\/convert-to-islam\.html/);
  });
});
