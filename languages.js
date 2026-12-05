// The languages candidates can use, in rough order of how often they appear in technical interviews.
// mode: the CodeMirror 5 mode; run: which in-browser engine executes it (null = review only).

export const LANGUAGES = [
  {
    id: 'java', label: 'Java', mode: 'text/x-java', run: null,
    starter: `import java.util.*;

class Solution {
    // Write your solution here


    public static void main(String[] args) {
        // Try it on an example
    }
}
`,
  },
  {
    id: 'python', label: 'Python 3', mode: 'python', run: 'python',
    starter: `from typing import List


def solve():
    # Write your solution here
    pass


if __name__ == "__main__":
    print(solve())
`,
  },
  {
    id: 'cpp', label: 'C++', mode: 'text/x-c++src', run: null,
    starter: `#include <bits/stdc++.h>
using namespace std;

// Write your solution here

int main() {
    return 0;
}
`,
  },
  {
    id: 'javascript', label: 'JavaScript', mode: 'text/javascript', run: 'javascript',
    starter: `// Write your solution here
function solve(input) {

}

console.log(solve());
`,
  },
  {
    id: 'typescript', label: 'TypeScript', mode: 'text/typescript', run: null,
    starter: `// Write your solution here
function solve(input: number[]): number {
  return 0;
}

console.log(solve([]));
`,
  },
  {
    id: 'csharp', label: 'C#', mode: 'text/x-csharp', run: null,
    starter: `using System;
using System.Collections.Generic;
using System.Linq;

public class Solution
{
    // Write your solution here

    public static void Main(string[] args)
    {
    }
}
`,
  },
  {
    id: 'go', label: 'Go', mode: 'text/x-go', run: null,
    starter: `package main

import "fmt"

// Write your solution here

func main() {
	fmt.Println("hello")
}
`,
  },
  {
    id: 'kotlin', label: 'Kotlin', mode: 'text/x-kotlin', run: null,
    starter: `// Write your solution here

fun main() {
    println("hello")
}
`,
  },
  {
    id: 'c', label: 'C', mode: 'text/x-csrc', run: null,
    starter: `#include <stdio.h>
#include <stdlib.h>

// Write your solution here

int main(void) {
    return 0;
}
`,
  },
  {
    id: 'swift', label: 'Swift', mode: 'text/x-swift', run: null,
    starter: `import Foundation

// Write your solution here

print("hello")
`,
  },
  {
    id: 'sql', label: 'SQL', mode: 'text/x-sql', run: 'sql',
    starter: `-- Tables: employees, departments, customers, orders, logins (see the schema on the left)
SELECT *
FROM employees
LIMIT 5;
`,
  },
  {
    id: 'text', label: 'Plain text', mode: 'text/plain', run: null,
    starter: '',
  },
];

export const byId = id => LANGUAGES.find(l => l.id === id) || LANGUAGES[0];
export const CODING_LANGUAGES = LANGUAGES.filter(l => l.id !== 'text');
