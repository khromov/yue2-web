// Threads that do parts of one piece of work.
#pragma once

#include <exception>
#include <mutex>
#include <thread>
#include <utility>
#include <vector>

// They are waited for on every way out of the block they are in, so what they work on has to be declared before them. An
// exception that nobody catches in a thread ends the program: here it goes to who waits.
struct Hands {
    template <typename Work> void give(Work work) {
        all.emplace_back([this, work = std::move(work)] {
            try {
                work();
            } catch (...) {
                const std::lock_guard<std::mutex> held(lock);
                wrong = std::current_exception();
            }
        });
    }

    // Waits for all of them, and throws what went wrong in one.
    void join() {
        wait();
        if (wrong) {
            std::rethrow_exception(std::exchange(wrong, nullptr));
        }
    }

    ~Hands() { wait(); }

  private:
    void wait() {
        for (auto & h : all) {
            h.join();
        }
        all.clear();
    }

    std::vector<std::thread> all;
    std::mutex               lock;
    std::exception_ptr       wrong;
};
