import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceLink} from '../static/js/utils/source-link.js';
test('the source anchor is the actual fact rather than a separate label',()=>{const html=sourceLink('15 000 USD','https://example.edu/fees');assert.match(html,/>15 000 USD<\/a>/);assert.doesNotMatch(html,/Источник|Official source/);assert.match(html,/noopener noreferrer/);});
test('unsafe links retain readable escaped facts without a clickable target',()=>{for(const url of ['javascript:alert(1)','data:text/html,x','https://user:secret@example.edu/',''])assert.equal(sourceLink('<script>',''+url),'&lt;script&gt;');});
test('source labels and tooltip text cannot inject HTML',()=>{const html=sourceLink('<img onerror=x>','https://example.edu/fees',{title:'" onclick="bad'});assert.doesNotMatch(html,/<img/);assert.match(html,/&lt;img onerror=x&gt;/);assert.match(html,/&quot; onclick=&quot;bad/);});
