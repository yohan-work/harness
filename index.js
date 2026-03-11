import { exec } from 'child_process';
import { promises as fs } from 'fs';
import { promisify } from 'util';

const execAsync = promisify(exec);

const OLLAMA_URL = 'http://localhost:11434/api/generate';
const MODEL = 'llama3.2'; // Override if another model is desired

/**
 * Calls the local Ollama API to generate code.
 */
async function generateCode(prompt) {
  console.log(`\n[Ollama] Generating code using model: ${MODEL}...`);
  try {
    const response = await fetch(OLLAMA_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: MODEL,
        prompt: prompt,
        stream: false
      })
    });

    if (!response.ok) {
      throw new Error(`HTTP Error: ${response.status} ${response.statusText}`);
    }

    const data = await response.json();
    return data.response;
  } catch (error) {
    console.error(`[Ollama] Error during API call: ${error.message}`);
    throw error;
  }
}

/**
 * Extracts python code from a markdown-formatted response string.
 */
function extractPythonCode(response) {
  console.log('[Guardrail] Parsing response for python code block...');

  // Matches ```python ... ``` content
  const regex = /```python\s*([\s\S]*?)\s*```/i;
  const match = response.match(regex);

  if (match && match[1]) {
    console.log('[Guardrail] Successfully extracted python code.');
    return match[1].trim();
  } else {
    console.error('[Guardrail] Failed to find ```python block in the response.');
    console.log('[Guardrail] Raw response received:\n', response);
    throw new Error('FORMAT_ERROR: The response did not contain a valid ```python code block.');
  }
}

/**
 * Saves and executes the given python code inside a sandbox environment (local process).
 */
async function executePython(code) {
  const filename = 'temp.py';
  console.log(`[Sandbox] Saving code to ${filename}...`);
  await fs.writeFile(filename, code, 'utf8');

  console.log(`[Sandbox] Executing ${filename}...`);
  try {
    // We try to run with python3, or python
    const { stdout, stderr } = await execAsync(`python3 ${filename}`);
    console.log(`[Sandbox] Execution STDOUT:\n${stdout}`);
    if (stderr) {
      console.warn(`[Sandbox] Execution STDERR (Warning):\n${stderr}`);
    }
    return { stdout, stderr };
  } catch (error) {
    console.error(`[Sandbox] Execution failed with Exit Code: ${error.code}`);
    // If there is an error, the exec block rejects with error object containing stdout/stderr
    throw new Error(`EXECUTION_ERROR: ${error.stderr || error.message}`);
  }
}

/**
 * The main self-correcting workflow.
 */
async function runWorkflow() {
  const maxRetries = 5;
  let attempt = 1;
  const initialGoal = "1부터 100까지 소수를 구해 prime_numbers.txt 파일로 저장하는 파이썬 코드 작성하는데, 첫 번째 시도에는 반드시 문법적으로 틀린 파이썬 코드를 작성해서 SyntaxError를 발생시켜라. 예를 들어 콜론(:)을 빼먹거나 들여쓰기를 틀리게 작성해라.";
  const systemConstraints = "설명 없이 파이썬 코드만 작성하고, 코드는 반드시 ```python 으로 감쌀 것.";

  let currentPrompt = `목표: ${initialGoal}\n제약 조건: ${systemConstraints}`;

  while (attempt <= maxRetries) {
    console.log(`\n========================================`);
    console.log(`[Workflow] Attempt ${attempt} / ${maxRetries}`);
    console.log(`========================================`);

    try {
      // 1. Generate code from prompt
      let rawResponse = await generateCode(currentPrompt);

      // Force format error on attempt 1 for demonstration
      if (attempt === 1) {
        console.log('[Demo] Intentionally breaking the format to demonstrate Self-Correction...');
        rawResponse = "여기는 코드 없이 설명만 있는 잘못된 응답입니다.";
      }
      
      // 2. Extract code
      let pythonCode = extractPythonCode(rawResponse);

      // Force execution error on attempt 2 for demonstration
      if (attempt === 2) {
        console.log('[Demo] Intentionally injecting SyntaxError to demonstrate Self-Correction...');
        pythonCode = "for i in range(10)\n  print(i)"; // Missing colon
      }
      
      // 3. Execute code
      await executePython(pythonCode);

      console.log('\n[Workflow] 작업 완료! 자가 수정 루프를 성공적으로 종료합니다.');
      break;
    } catch (error) {
      console.error(`\n[Workflow] 오류 발생: ${error.message}`);

      if (attempt === maxRetries) {
        console.error(`[Workflow] 최대 재시도 횟수(${maxRetries})를 초과했습니다. 작업을 종료합니다.`);
        break;
      }

      // Update prompt for self-correction feedback loop
      console.log(`[Workflow] 피드백을 기반으로 프롬프트를 재구성하여 다음 시도를 준비합니다...`);

      if (error.message.startsWith('FORMAT_ERROR')) {
        currentPrompt = `이전 시도에서 당신의 응답이 포맷 규칙을 어겼습니다. ${systemConstraints} 이전 요령을 수정해서 재작성해주세요.\n초기 목표: ${initialGoal}`;
      } else if (error.message.startsWith('EXECUTION_ERROR')) {
        currentPrompt = `이전 작성한 코드 실행 중 다음 에러가 발생했습니다:\n\n${error.message}\n\n이 에러를 분석하고 수정한 전체 코드를 다시 작성해 줘. ${systemConstraints}\n초기 목표: ${initialGoal}`;
      } else {
        // Unknown error - try to pass it to LLM anyway, or just retry with general error
        currentPrompt = `알 수 없는 오류가 발생했습니다: ${error.message}\n${systemConstraints}\n초기 목표: ${initialGoal}`;
      }

      attempt++;
    }
  }
}

// Start the workflow
runWorkflow();
