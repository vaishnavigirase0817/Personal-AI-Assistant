const EXTENSION_LANGUAGE_MAP = {
  java: { language: 'java', ext: 'java' },
  python: { language: 'python', ext: 'py' },
  py: { language: 'python', ext: 'py' },
  javascript: { language: 'javascript', ext: 'js' },
  js: { language: 'javascript', ext: 'js' },
  typescript: { language: 'typescript', ext: 'ts' },
  ts: { language: 'typescript', ext: 'ts' },
  html: { language: 'html', ext: 'html' },
  css: { language: 'css', ext: 'css' },
  cpp: { language: 'cpp', ext: 'cpp' },
  'c++': { language: 'cpp', ext: 'cpp' },
  markdown: { language: 'markdown', ext: 'md' },
  json: { language: 'json', ext: 'json' },
  text: { language: 'text', ext: 'txt' },
  txt: { language: 'text', ext: 'txt' },
};

const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'to',
  'for',
  'of',
  'in',
  'on',
  'and',
  'with',
  'write',
  'create',
  'make',
  'program',
  'script',
  'code',
  'file',
  'java',
  'python',
  'javascript',
  'typescript',
  'whether',
  'check',
  'calculate',
  'find',
  'number',
  'is',
  'that',
  'my',
  'documents',
  'desktop',
  'downloads',
  'folder',
  'directory',
  'open',
  'it',
  'vs',
  'vscode',
]);

export function extractExplicitFileName(instruction) {
  const match = instruction.match(/\b([A-Za-z][A-Za-z0-9_-]*\.[A-Za-z0-9]{1,8})\b/);
  return match ? match[1] : null;
}

export function detectLanguageFromText(instruction, explicitFileName = null) {
  if (explicitFileName) {
    const ext = explicitFileName.split('.').pop().toLowerCase();
    if (EXTENSION_LANGUAGE_MAP[ext]) {
      return EXTENSION_LANGUAGE_MAP[ext];
    }
    return { language: 'text', ext };
  }

  const lower = instruction.toLowerCase();
  if (/\bjava\b/.test(lower)) {
    return EXTENSION_LANGUAGE_MAP.java;
  }
  if (/\bpython\b/.test(lower)) {
    return EXTENSION_LANGUAGE_MAP.python;
  }
  if (/\bjavascript\b/.test(lower)) {
    return EXTENSION_LANGUAGE_MAP.javascript;
  }
  if (/\btypescript\b/.test(lower)) {
    return EXTENSION_LANGUAGE_MAP.typescript;
  }
  if (/\bhtml\b/.test(lower)) {
    return EXTENSION_LANGUAGE_MAP.html;
  }
  if (/\bc\+\+\b|\bcpp\b/.test(lower)) {
    return EXTENSION_LANGUAGE_MAP.cpp;
  }
  if (/\bmarkdown\b/.test(lower)) {
    return EXTENSION_LANGUAGE_MAP.markdown;
  }

  return EXTENSION_LANGUAGE_MAP.text;
}

function toPascalCase(words) {
  return words
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join('');
}

function inferStemFromTopic(topic, fallbackStem = 'Program') {
  const lower = topic.toLowerCase();
  if (lower.includes('prime')) {
    return 'PrimeCheck';
  }
  if (lower.includes('factorial')) {
    return 'Factorial';
  }
  if (lower.includes('fibonacci')) {
    return 'Fibonacci';
  }
  if (lower.includes('palindrome')) {
    return 'PalindromeCheck';
  }
  if (lower.includes('hello')) {
    return 'HelloWorld';
  }
  if (lower.includes('even') || lower.includes('odd')) {
    return 'EvenOddCheck';
  }
  if (lower.includes('reverse')) {
    return 'ReverseString';
  }

  const meaningfulWords = lower
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((word) => word && !STOP_WORDS.has(word))
    .slice(0, 3);

  if (meaningfulWords.length === 0) {
    return fallbackStem;
  }
  return toPascalCase(meaningfulWords);
}

function sanitizeJavaClassName(stem) {
  const cleaned = stem.replace(/[^A-Za-z0-9_]/g, '');
  if (!cleaned) {
    return 'Main';
  }
  return /^[0-9]/.test(cleaned) ? `Program${cleaned}` : cleaned;
}

function generateJavaCode(className, topic) {
  const lower = topic.toLowerCase();

  if (lower.includes('prime')) {
    return `import java.util.Scanner;

public class ${className} {
    public static boolean isPrime(int number) {
        if (number <= 1) {
            return false;
        }
        for (int i = 2; i <= Math.sqrt(number); i++) {
            if (number % i == 0) {
                return false;
            }
        }
        return true;
    }

    public static void main(String[] args) {
        try (Scanner scanner = new Scanner(System.in)) {
            int value;
            if (args.length > 0) {
                value = Integer.parseInt(args[0]);
            } else {
                System.out.print("Enter an integer: ");
                value = scanner.hasNextInt() ? scanner.nextInt() : 17;
            }
            if (isPrime(value)) {
                System.out.println(value + " is a prime number.");
            } else {
                System.out.println(value + " is not a prime number.");
            }
        }
    }
}
`;
  }

  if (lower.includes('factorial')) {
    return `import java.util.Scanner;

public class ${className} {
    public static long factorial(int n) {
        if (n < 0) {
            throw new IllegalArgumentException("Number must be non-negative.");
        }
        long result = 1;
        for (int i = 2; i <= n; i++) {
            result *= i;
        }
        return result;
    }

    public static void main(String[] args) {
        try (Scanner scanner = new Scanner(System.in)) {
            int n;
            if (args.length > 0) {
                n = Integer.parseInt(args[0]);
            } else {
                System.out.print("Enter a non-negative integer: ");
                n = scanner.hasNextInt() ? scanner.nextInt() : 5;
            }
            System.out.println("Factorial of " + n + " is: " + factorial(n));
        }
    }
}
`;
  }

  if (lower.includes('fibonacci')) {
    return `import java.util.Scanner;

public class ${className} {
    public static void printFibonacci(int count) {
        long first = 0;
        long second = 1;
        for (int i = 0; i < count; i++) {
            System.out.print(first + (i < count - 1 ? " " : ""));
            long next = first + second;
            first = second;
            second = next;
        }
        System.out.println();
    }

    public static void main(String[] args) {
        try (Scanner scanner = new Scanner(System.in)) {
            int terms;
            if (args.length > 0) {
                terms = Integer.parseInt(args[0]);
            } else {
                System.out.print("Enter number of terms: ");
                terms = scanner.hasNextInt() ? scanner.nextInt() : 8;
            }
            printFibonacci(Math.max(terms, 0));
        }
    }
}
`;
  }

  if (lower.includes('palindrome')) {
    return `import java.util.Scanner;

public class ${className} {
    public static boolean isPalindrome(String input) {
        String cleaned = input.replaceAll("[^A-Za-z0-9]", "").toLowerCase();
        int left = 0;
        int right = cleaned.length() - 1;
        while (left < right) {
            if (cleaned.charAt(left) != cleaned.charAt(right)) {
                return false;
            }
            left++;
            right--;
        }
        return true;
    }

    public static void main(String[] args) {
        try (Scanner scanner = new Scanner(System.in)) {
            System.out.print("Enter text: ");
            String text = scanner.nextLine();
            System.out.println(isPalindrome(text) ? "Palindrome" : "Not a palindrome");
        }
    }
}
`;
  }

  if (lower.includes('even') || lower.includes('odd')) {
    return `import java.util.Scanner;

public class ${className} {
    public static void main(String[] args) {
        try (Scanner scanner = new Scanner(System.in)) {
            System.out.print("Enter an integer: ");
            int num = scanner.nextInt();
            System.out.println(num + (num % 2 == 0 ? " is even." : " is odd."));
        }
    }
}
`;
  }

  if (lower.includes('hello')) {
    return `public class ${className} {
    public static void main(String[] args) {
        System.out.println("Hello, World!");
    }
}
`;
  }

  return `// Generated starter Java file for: ${topic.trim()}
public class ${className} {
    public static void main(String[] args) {
        System.out.println("Ready: ${className}");
    }
}
`;
}

function generatePythonCode(topic) {
  const lower = topic.toLowerCase();
  if (lower.includes('prime')) {
    return `def is_prime(number: int) -> bool:
    if number <= 1:
        return False
    for divisor in range(2, int(number ** 0.5) + 1):
        if number % divisor == 0:
            return False
    return True


if __name__ == "__main__":
    value = int(input("Enter an integer: "))
    print(f"{value} is prime." if is_prime(value) else f"{value} is not prime.")
`;
  }

  if (lower.includes('factorial')) {
    return `def factorial(n: int) -> int:
    if n < 0:
        raise ValueError("n must be non-negative")
    result = 1
    for i in range(2, n + 1):
        result *= i
    return result


if __name__ == "__main__":
    value = int(input("Enter a non-negative integer: "))
    print(f"Factorial of {value} is {factorial(value)}")
`;
  }

  return `# Starter Python script for: ${topic.trim()}
def main() -> None:
    print("Hello from Personal AI Assistant!")


if __name__ == "__main__":
    main()
`;
}

function generateJavaScriptCode(topic) {
  const lower = topic.toLowerCase();
  if (lower.includes('prime')) {
    return `function isPrime(number) {
  if (number <= 1) return false;
  for (let i = 2; i <= Math.sqrt(number); i += 1) {
    if (number % i === 0) return false;
  }
  return true;
}

console.log('isPrime(17):', isPrime(17));
`;
  }

  if (lower.includes('factorial')) {
    return `function factorial(n) {
  if (n < 0) throw new RangeError('n must be non-negative');
  let result = 1;
  for (let i = 2; i <= n; i += 1) {
    result *= i;
  }
  return result;
}

console.log('factorial(5):', factorial(5));
`;
  }

  return `// Starter JavaScript file for: ${topic.trim()}
function main() {
  console.log('Hello from Personal AI Assistant');
}

main();
`;
}

export function generateCodeSpec(instruction, explicitFileName = null) {
  const { language, ext } = detectLanguageFromText(instruction, explicitFileName);
  const stem = explicitFileName
    ? explicitFileName.replace(/\.[^.]+$/, '')
    : inferStemFromTopic(instruction, language === 'java' ? 'Program' : 'script');

  const finalFileName = explicitFileName || `${stem}.${ext}`;

  let content;
  let expectedSnippet;

  if (language === 'java') {
    const className = sanitizeJavaClassName(stem);
    content = generateJavaCode(className, instruction);
    expectedSnippet = `public class ${className}`;
  } else if (language === 'python') {
    content = generatePythonCode(instruction);
    expectedSnippet = 'if __name__ == "__main__":';
  } else if (language === 'javascript' || language === 'typescript') {
    content = generateJavaScriptCode(instruction);
    expectedSnippet = 'function ';
  } else if (language === 'html') {
    content = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${stem}</title>
  </head>
  <body>
    <h1>${stem}</h1>
  </body>
</html>
`;
    expectedSnippet = '<!doctype html>';
  } else {
    content = `Created by Personal AI Assistant\nTopic: ${instruction.trim()}\n`;
    expectedSnippet = 'Personal AI Assistant';
  }

  return {
    language,
    fileName: finalFileName,
    content,
    expectedSnippet,
  };
}
