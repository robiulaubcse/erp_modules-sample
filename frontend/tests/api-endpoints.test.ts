import assert from 'assert';
import resetPasswordHandler from '../api/admin/reset-password';
import plannerSuggestHandler from '../api/planner/suggest';
import healthHandler from '../api/health';
import { checkUserRateLimit } from '../api/lib/firebase-admin';

// Mock response creator
function createMockResponse() {
  const res: any = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(data: any) {
      this.body = data;
      return this;
    },
    setHeader(name: string, value: string) {
      this.headers[name] = value;
      return this;
    }
  };
  return res;
}

async function runApiEndpointTests() {
  console.log('🧪 Running Test Suite: Vercel Serverless API Endpoints');

  // Test 1: /api/health returns 200 with matching project and database IDs
  {
    const req: any = { method: 'GET' };
    const res = createMockResponse();
    await healthHandler(req, res);
    assert.strictEqual(res.statusCode, 200, 'Health check should return 200');
    assert.strictEqual(res.body.status, 'ok');
    assert.strictEqual(res.body.firebase.databaseId, 'ai-studio-5e3e61f7-3e60-4682-b3ae-b89b237e93e6');
    assert.strictEqual(res.body.firebase.projectId, 'gen-lang-client-0341117622');
    console.log('  ✓ /api/health returned 200 with correct database ID and project ID');
  }

  // Test 2: /api/admin/reset-password rejects GET with 405 Method Not Allowed
  {
    const req: any = { method: 'GET', headers: {} };
    const res = createMockResponse();
    await resetPasswordHandler(req, res);
    assert.strictEqual(res.statusCode, 405, 'GET should return 405');
    assert.strictEqual(res.body.error, 'Method Not Allowed');
    console.log('  ✓ /api/admin/reset-password rejects GET with 405');
  }

  // Test 3: /api/admin/reset-password rejects missing Authorization header with 401
  {
    const req: any = { method: 'POST', headers: {}, body: { targetUid: '123', newPassword: 'secretPassword123' } };
    const res = createMockResponse();
    await resetPasswordHandler(req, res);
    assert.strictEqual(res.statusCode, 401, 'Missing token should return 401');
    assert.strictEqual(res.body.error, 'Unauthorized');
    console.log('  ✓ /api/admin/reset-password rejects missing Authorization header with 401');
  }

  // Test 4: /api/admin/reset-password rejects malformed Bearer token with 401
  {
    const req: any = { method: 'POST', headers: { authorization: 'Basic dXNlcjpwYXNz' } };
    const res = createMockResponse();
    await resetPasswordHandler(req, res);
    assert.strictEqual(res.statusCode, 401, 'Non-Bearer auth should return 401');
    console.log('  ✓ /api/admin/reset-password rejects non-Bearer header with 401');
  }

  // Test 5: /api/planner/suggest rejects GET with 405 Method Not Allowed
  {
    const req: any = { method: 'GET', headers: {} };
    const res = createMockResponse();
    await plannerSuggestHandler(req, res);
    assert.strictEqual(res.statusCode, 405, 'GET should return 405');
    console.log('  ✓ /api/planner/suggest rejects GET with 405');
  }

  // Test 6: /api/planner/suggest rejects missing Authorization header with 401
  {
    const req: any = { method: 'POST', headers: {}, body: {} };
    const res = createMockResponse();
    await plannerSuggestHandler(req, res);
    assert.strictEqual(res.statusCode, 401, 'Missing token should return 401');
    assert.strictEqual(res.body.error, 'Unauthorized');
    console.log('  ✓ /api/planner/suggest rejects missing Authorization header with 401');
  }

  // Test 7: Rate limiter blocks after 10 requests / minute
  {
    const testUid = 'test-rate-limit-user-' + Date.now();
    for (let i = 0; i < 10; i++) {
      const status = checkUserRateLimit(testUid);
      assert.strictEqual(status.allowed, true, `Request #${i + 1} within quota should be allowed`);
    }
    const overflowStatus = checkUserRateLimit(testUid);
    assert.strictEqual(overflowStatus.allowed, false, '11th request within window must be rate limited');
    assert.ok(overflowStatus.retryAfterSeconds > 0, 'retryAfterSeconds must be greater than 0');
    console.log('  ✓ Rate limiter correctly enforces 10 requests / min per UID (returns 429 status condition)');
  }

  console.log('✅ Vercel Serverless API Endpoints Suite: ALL TESTS PASSED\n');
}

runApiEndpointTests().catch(err => {
  console.error('❌ API Endpoint Test Failed:', err);
  process.exit(1);
});
