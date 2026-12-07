// Starter projects for "Project" questions. Each template is a small but real project: the Spring Boot one
// builds and runs with `mvn spring-boot:run`; the frontend ones run in the room's live preview and also with
// `npm install && npm run dev` (Vite) after downloading.

const SPRING_POM = `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0"
         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">
    <modelVersion>4.0.0</modelVersion>

    <parent>
        <groupId>org.springframework.boot</groupId>
        <artifactId>spring-boot-starter-parent</artifactId>
        <version>3.3.5</version>
        <relativePath/>
    </parent>

    <groupId>com.example</groupId>
    <artifactId>demo</artifactId>
    <version>0.0.1-SNAPSHOT</version>
    <name>demo</name>

    <properties>
        <java.version>17</java.version>
    </properties>

    <dependencies>
        <dependency>
            <groupId>org.springframework.boot</groupId>
            <artifactId>spring-boot-starter-web</artifactId>
        </dependency>
        <dependency>
            <groupId>org.springframework.boot</groupId>
            <artifactId>spring-boot-starter-validation</artifactId>
        </dependency>
        <dependency>
            <groupId>org.springframework.boot</groupId>
            <artifactId>spring-boot-starter-test</artifactId>
            <scope>test</scope>
        </dependency>
    </dependencies>

    <build>
        <plugins>
            <plugin>
                <groupId>org.springframework.boot</groupId>
                <artifactId>spring-boot-maven-plugin</artifactId>
            </plugin>
        </plugins>
    </build>
</project>
`;

const SPRING = {
  'pom.xml': SPRING_POM,
  'src/main/java/com/example/demo/DemoApplication.java': `package com.example.demo;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

@SpringBootApplication
public class DemoApplication {

    public static void main(String[] args) {
        SpringApplication.run(DemoApplication.class, args);
    }
}
`,
  'src/main/java/com/example/demo/task/Task.java': `package com.example.demo.task;

public record Task(Long id, String title, boolean done) {
}
`,
  'src/main/java/com/example/demo/task/TaskService.java': `package com.example.demo.task;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;

import org.springframework.stereotype.Service;

@Service
public class TaskService {

    private final Map<Long, Task> tasks = new ConcurrentHashMap<>();
    private final AtomicLong ids = new AtomicLong();

    public List<Task> findAll() {
        return List.copyOf(tasks.values());
    }

    public Optional<Task> findById(Long id) {
        return Optional.ofNullable(tasks.get(id));
    }

    public Task create(String title) {
        Task task = new Task(ids.incrementAndGet(), title, false);
        tasks.put(task.id(), task);
        return task;
    }
}
`,
  'src/main/java/com/example/demo/task/TaskController.java': `package com.example.demo.task;

import java.util.List;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/tasks")
public class TaskController {

    private final TaskService service;

    public TaskController(TaskService service) {
        this.service = service;
    }

    @GetMapping
    public List<Task> all() {
        return service.findAll();
    }

    @GetMapping("/{id}")
    public ResponseEntity<Task> one(@PathVariable Long id) {
        return ResponseEntity.of(service.findById(id));
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public Task create(@RequestBody NewTask body) {
        return service.create(body.title());
    }

    public record NewTask(String title) {
    }
}
`,
  'src/main/resources/application.properties': `spring.application.name=demo
server.port=8080
`,
  'src/test/java/com/example/demo/DemoApplicationTests.java': `package com.example.demo;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;

@SpringBootTest
class DemoApplicationTests {

    @Test
    void contextLoads() {
    }
}
`,
  'README.md': `# Spring Boot project

Run it (Java 17+ and Maven):

    mvn spring-boot:run

Then try:

    curl localhost:8080/api/tasks
    curl -X POST localhost:8080/api/tasks -H 'Content-Type: application/json' -d '{"title":"Write tests"}'

Tests: \`mvn test\`
`,
};

const REACT = {
  'index.html': `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>React app</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.jsx"></script>
  </body>
</html>
`,
  'src/main.jsx': `import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './App.css';

createRoot(document.getElementById('root')).render(<App />);
`,
  'src/App.jsx': `import { useState } from 'react';

export default function App() {
  const [count, setCount] = useState(0);

  return (
    <main className="app">
      <h1>Hello, React</h1>
      <button onClick={() => setCount(count + 1)}>Clicked {count} times</button>
    </main>
  );
}
`,
  'src/App.css': `body { font-family: system-ui, sans-serif; margin: 0; background: #f6f7fb; color: #171a2e; }
.app { max-width: 640px; margin: 40px auto; padding: 0 16px; }
button { font: inherit; padding: 8px 16px; border-radius: 8px; border: 1px solid #6b5be2; background: #6b5be2; color: #fff; cursor: pointer; }
`,
  'package.json': `{
  "name": "react-app",
  "private": true,
  "version": "0.0.0",
  "type": "module",
  "scripts": { "dev": "vite", "build": "vite build" },
  "dependencies": { "react": "^18.3.1", "react-dom": "^18.3.1" },
  "devDependencies": { "@vitejs/plugin-react": "^4.3.0", "vite": "^5.4.0" }
}
`,
  'vite.config.js': `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({ plugins: [react()] });
`,
};

const VUE = {
  'index.html': `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Vue app</title>
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="/src/main.js"></script>
  </body>
</html>
`,
  'src/main.js': `import { createApp } from 'vue';
import App from './App.js';
import './style.css';

createApp(App).mount('#app');
`,
  'src/App.js': `import { ref, computed } from 'vue';

export default {
  setup() {
    const count = ref(0);
    const double = computed(() => count.value * 2);
    return { count, double };
  },
  template: \`
    <main class="app">
      <h1>Hello, Vue</h1>
      <button @click="count++">Clicked {{ count }} times</button>
      <p>Double: {{ double }}</p>
    </main>
  \`,
};
`,
  'src/style.css': `body { font-family: system-ui, sans-serif; margin: 0; background: #f6f7fb; color: #171a2e; }
.app { max-width: 640px; margin: 40px auto; padding: 0 16px; }
button { font: inherit; padding: 8px 16px; border-radius: 8px; border: 1px solid #42b883; background: #42b883; color: #fff; cursor: pointer; }
`,
  'package.json': `{
  "name": "vue-app",
  "private": true,
  "version": "0.0.0",
  "type": "module",
  "scripts": { "dev": "vite", "build": "vite build" },
  "dependencies": { "vue": "^3.5.0" },
  "devDependencies": { "vite": "^5.4.0" }
}
`,
  'vite.config.js': `import { defineConfig } from 'vite';

// Templates written as strings need the build of Vue that includes the template compiler
export default defineConfig({ resolve: { alias: { vue: 'vue/dist/vue.esm-bundler.js' } } });
`,
};

const WEB = {
  'index.html': `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Web page</title>
    <link rel="stylesheet" href="style.css" />
  </head>
  <body>
    <main class="app">
      <h1>Hello, web</h1>
      <button id="btn">Click me</button>
      <p id="out"></p>
    </main>
    <script src="script.js"></script>
  </body>
</html>
`,
  'style.css': `body { font-family: system-ui, sans-serif; margin: 0; background: #f6f7fb; color: #171a2e; }
.app { max-width: 640px; margin: 40px auto; padding: 0 16px; }
button { font: inherit; padding: 8px 16px; border-radius: 8px; border: 1px solid #6b5be2; background: #6b5be2; color: #fff; cursor: pointer; }
`,
  'script.js': `let clicks = 0;
document.getElementById('btn').addEventListener('click', () => {
  clicks += 1;
  document.getElementById('out').textContent = \`Clicked \${clicks} times\`;
});
`,
};

/** kind: 'backend' runs outside the browser (checks + download); 'frontend' runs in the live preview. */
export const TEMPLATES = {
  springboot: { id: 'springboot', label: 'Spring Boot (Java 17, Maven)', short: 'Spring Boot', kind: 'backend', open: 'src/main/java/com/example/demo/task/TaskController.java', files: SPRING },
  react: { id: 'react', label: 'React (JSX)', short: 'React', kind: 'frontend', open: 'src/App.jsx', files: REACT },
  vue: { id: 'vue', label: 'Vue 3', short: 'Vue', kind: 'frontend', open: 'src/App.js', files: VUE },
  web: { id: 'web', label: 'HTML, CSS and JavaScript', short: 'HTML/CSS/JS', kind: 'frontend', open: 'index.html', files: WEB },
};
export const templateOf = id => TEMPLATES[id] || TEMPLATES.web;

const SPRING_PROMPT = 'Work in the project files. Explain your design as you go. The room checks the project structure and lists your endpoints; the interviewer can download it and run it with mvn spring-boot:run.';
const FRONT_PROMPT = 'Work in the project files and use ▶ Run preview to see the result. Talk through your component structure and state as you go.';

/** Ready-made project tasks for the question bank. */
export const PROJECT_QUESTIONS = [
  {
    id: 'project-spring-crud', template: 'springboot', category: 'Spring Boot', question: 'Complete the Tasks REST API: update, delete and mark as done',
    prompt: `The starter project has GET /api/tasks, GET /api/tasks/{id} and POST /api/tasks. Add PUT /api/tasks/{id} (rename), PATCH /api/tasks/{id}/done and DELETE /api/tasks/{id}. Return 404 for unknown ids and 201 with a Location header on create.\n\n${SPRING_PROMPT}`,
    answer: 'Look for: correct HTTP verbs and status codes (201 + Location, 204 on delete, 404 for missing ids via ResponseEntity or an exception handler); service methods that are thread-safe (ConcurrentHashMap#computeIfPresent); records stay immutable (return a new Task); no business logic in the controller.',
  },
  {
    id: 'project-spring-validation', template: 'springboot', category: 'Spring Boot', question: 'Add validation and a global error handler to the Tasks API',
    prompt: `Reject blank titles and titles over 100 characters with 400 Bad Request. Add a @RestControllerAdvice that returns errors as RFC 7807 problem details (ProblemDetail) for validation errors and for unknown task ids.\n\n${SPRING_PROMPT}`,
    answer: 'Look for: @NotBlank/@Size on the request record and @Valid on the @RequestBody; @RestControllerAdvice with @ExceptionHandler(MethodArgumentNotValidException) building ProblemDetail.forStatusAndDetail(BAD_REQUEST, …) with field errors; a TaskNotFoundException mapped to 404; spring.mvc.problemdetails.enabled=true as an alternative.',
  },
  {
    id: 'project-spring-paging', template: 'springboot', category: 'Spring Boot', question: 'Add search, filtering and pagination to GET /api/tasks',
    prompt: `Support GET /api/tasks?q=report&done=false&page=0&size=20, sorted by id. Return the items plus total count and page info. Explain how this would change with Spring Data JPA.\n\n${SPRING_PROMPT}`,
    answer: 'Look for: @RequestParam with defaults and bounds on size; filtering in the service, not the controller; a response record {items, page, size, total}; mention of Pageable/Page<T> and derived queries (findByTitleContainingIgnoreCaseAndDone) or Specifications with JPA, plus an index on the searched columns.',
  },
  {
    id: 'project-react-todo', template: 'react', category: 'React', question: 'Build a todo list in React: add, complete, delete and filter',
    prompt: `Replace the counter with a todo app: an input to add items (Enter or button), a checkbox to complete, a delete button, and All / Active / Done filters with a count of remaining items.\n\n${FRONT_PROMPT}`,
    answer: 'Look for: state kept as an array of {id, text, done} updated immutably; keys on list items (stable ids, not indexes); derived values (filtered list, remaining count) computed, not stored; controlled input; small components (TodoItem, Filters) with props; accessible labels for the checkbox and buttons.',
  },
  {
    id: 'project-react-search', template: 'react', category: 'React', question: 'Searchable, sortable user table in React with loading and error states',
    prompt: `Create a fake API (a function returning a Promise that resolves after 500 ms with 20 users, and fails 1 in 5 times). Show a loading state, an error with Retry, a search box filtering by name, and click-to-sort columns.\n\n${FRONT_PROMPT}`,
    answer: 'Look for: useEffect with cleanup/ignore flag to avoid setting state after unmount; status state (idle/loading/error/success) rather than several booleans; useMemo for filtered + sorted rows; debounced search optional; sort state {key, dir} toggling; retry re-runs the effect.',
  },
  {
    id: 'project-vue-form', template: 'vue', category: 'Vue', question: 'Build a sign-up form in Vue with live validation',
    prompt: `Fields: name, email, password, confirm password. Show errors under each field as the user types (after the field was touched), disable Submit until valid, and show a success message after submit.\n\n${FRONT_PROMPT}`,
    answer: 'Look for: reactive form state (reactive/ref), computed validation errors, a touched map so errors appear only after blur, v-model bindings, :disabled bound to a computed isValid, preventing default submit, and clear error messages.',
  },
  {
    id: 'project-web-modal', template: 'web', category: 'HTML/CSS/JS', question: 'Responsive product card grid with an accessible modal',
    prompt: `Show 6 product cards in a grid: 3 columns on desktop, 2 on tablet, 1 on phone. Clicking a card opens a modal with details; it closes on ×, Escape or a click outside, and focus returns to the card.\n\n${FRONT_PROMPT}`,
    answer: 'Look for: CSS grid with media queries or repeat(auto-fill, minmax()); a <dialog> element or role="dialog" with aria-modal and a label; Escape and backdrop handling; focus moved into the modal and restored afterwards; buttons rather than clickable divs.',
  },
];
