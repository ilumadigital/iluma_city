import { setTimeout } from 'node:timers/promises';

const token = process.env.CITY_FINANCIAL_WORKER_TOKEN;
if (!token || !/^[a-f0-9]{64}$/i.test(token)) throw new Error('Missing staging worker token');

let delay = 2000;
while (true) {
  try {
    const response = await fetch('http://app:3000/api/city/financial/worker',{
      method:'POST',headers:{authorization:'Bearer '+token},signal:AbortSignal.timeout(25000)
    });
    if (!response.ok) throw new Error('Worker returned HTTP '+response.status);
    delay = 2000;
  } catch (issue) {
    console.error(issue.message);
    delay = Math.min(delay*2,30000);
  }
  await setTimeout(delay);
}
