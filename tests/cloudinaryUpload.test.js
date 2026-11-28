'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const { uploadImage, parseCloudinaryUrl } = require('../server/controllers/uploadController');

const file = { buffer: Buffer.from('x'), size: 1, mimetype: 'image/png', originalname: 'a.png' };
const realPost = axios.post;
const OLD = { c: process.env.CLOUDINARY_URL, i: process.env.IMGBB_API_KEY };
function restore() {
  axios.post = realPost;
  if (OLD.c === undefined) delete process.env.CLOUDINARY_URL; else process.env.CLOUDINARY_URL = OLD.c;
  if (OLD.i === undefined) delete process.env.IMGBB_API_KEY; else process.env.IMGBB_API_KEY = OLD.i;
}

test('parses CLOUDINARY_URL', () => {
  assert.deepEqual(parseCloudinaryUrl('cloudinary://k:s@cl'), { apiKey: 'k', apiSecret: 's', cloudName: 'cl' });
  assert.equal(parseCloudinaryUrl(''), null);
});

test('uses cloudinary when configured', async (t) => {
  t.after(restore);
  process.env.CLOUDINARY_URL = 'cloudinary://k:s@cl';
  const calls = [];
  axios.post = async (url) => { calls.push(url); return { status: 200, data: { secure_url: 'https://res.cloudinary.com/cl/a.jpg' } }; };
  const r = await uploadImage(file);
  assert.equal(r.url, 'https://res.cloudinary.com/cl/a.jpg');
  assert.match(calls[0], /api\.cloudinary\.com\/v1_1\/cl\/image\/upload/);
});

test('falls back to imgbb when cloudinary fails', async (t) => {
  t.after(restore);
  process.env.CLOUDINARY_URL = 'cloudinary://k:s@cl';
  process.env.IMGBB_API_KEY = 'x';
  let n = 0;
  axios.post = async () => {
    if (n++ === 0) throw new Error('boom');
    return { status: 200, data: { success: true, data: { image: { url: 'https://i.ibb.co/a.png' } } } };
  };
  assert.equal((await uploadImage(file)).url, 'https://i.ibb.co/a.png');
});

test('uses imgbb when cloudinary is not configured', async (t) => {
  t.after(restore);
  delete process.env.CLOUDINARY_URL;
  process.env.IMGBB_API_KEY = 'x';
  axios.post = async () => ({ status: 200, data: { success: true, data: { image: { url: 'https://i.ibb.co/b.png' } } } });
  assert.equal((await uploadImage(file)).url, 'https://i.ibb.co/b.png');
});
