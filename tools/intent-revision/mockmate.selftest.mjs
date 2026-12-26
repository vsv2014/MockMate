import test from 'node:test';
import assert from 'node:assert/strict';
import {createGenerationManager} from '../../shared/generationManager.js';
import {createTranscriptBuffer} from '../../shared/transcriptBuffer.js';
import {applyUtteranceCorrection} from '../../shared/questionCapture.js';

// Exercise the real shared modules from the current checkout; no provider,
// UI renderer, desktop app, network or customer transcript is required.
test('MockMate: a late provider result cannot commit after a topic switch',()=>{
  const manager=createGenerationManager();
  const old=manager.start({questionId:'synthetic-1'});
  assert(old.markGenerating());
  const current=manager.start({questionId:'synthetic-2',reason:'topic_switch'});
  assert.equal(old.signal.aborted,true);
  assert.equal(old.canCommit(),false);
  assert.equal(old.complete(),false);
  assert(current.markGenerating());
  assert(current.complete());
});

test('MockMate: manual cancellation rejects late completion',()=>{
  const manager=createGenerationManager();
  const active=manager.start({questionId:'synthetic-3'});
  assert(active.markGenerating());
  manager.cancelCurrent();
  assert.equal(active.signal.aborted,true);
  assert.equal(active.canCommit(),false);
  assert.equal(active.complete(),false);
});

test('MockMate: downstream question capture corrects a buffered topic',()=>{
  const buffer=createTranscriptBuffer();
  const meta={speakerRole:'interviewer'};
  buffer.push({text:'Design a seat reservation API',meta});
  buffer.push({text:'actually design a room reservation API',isFinal:true,meta});
  assert.equal(applyUtteranceCorrection(buffer.liveText()),'design a room reservation API');
});
