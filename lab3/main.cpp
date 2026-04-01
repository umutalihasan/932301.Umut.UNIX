#include <cstring>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <openssl/sha.h>
#include <string>
#include <sys/stat.h>
#include <unordered_map>
#include <vector>

namespace fs = std::filesystem;

struct FileEntry {
    fs::path path;
    std::uintmax_t size;
    std::string sha1;
    ino_t inode;
    dev_t device;
};

struct GroupKey {
    std::uintmax_t size;
    std::string sha1;

    bool operator==(const GroupKey& other) const {
        return size == other.size && sha1 == other.sha1;
    }
};

struct GroupKeyHash {
    std::size_t operator()(const GroupKey& key) const {
        std::size_t left = std::hash<std::uintmax_t>{}(key.size);
        std::size_t right = std::hash<std::string>{}(key.sha1);
        return left ^ (right << 1U);
    }
};

struct Summary {
    std::size_t scanned_files = 0;
    std::size_t duplicate_groups = 0;
    std::size_t replaced_files = 0;
    std::uintmax_t saved_bytes = 0;
};

std::string sha1_of_file(const fs::path& file_path) {
    std::ifstream input(file_path, std::ios::binary);
    if (!input) {
        throw std::runtime_error("Cannot open file: " + file_path.string());
    }

    SHA_CTX context;
    SHA1_Init(&context);

    char buffer[4096];
    while (input.good()) {
        input.read(buffer, sizeof(buffer));
        std::streamsize count = input.gcount();
        if (count > 0) {
            SHA1_Update(&context, buffer, static_cast<std::size_t>(count));
        }
    }

    unsigned char digest[SHA_DIGEST_LENGTH];
    SHA1_Final(digest, &context);

    std::ostringstream output;
    output << std::hex << std::setfill('0');
    for (unsigned char byte : digest) {
        output << std::setw(2) << static_cast<int>(byte);
    }

    return output.str();
}

bool same_content(const fs::path& left_path, const fs::path& right_path) {
    std::ifstream left(left_path, std::ios::binary);
    std::ifstream right(right_path, std::ios::binary);

    if (!left || !right) {
        return false;
    }

    char left_buffer[4096];
    char right_buffer[4096];

    while (left.good() || right.good()) {
        left.read(left_buffer, sizeof(left_buffer));
        right.read(right_buffer, sizeof(right_buffer));

        std::streamsize left_count = left.gcount();
        std::streamsize right_count = right.gcount();

        if (left_count != right_count) {
            return false;
        }

        if (std::memcmp(left_buffer, right_buffer, static_cast<std::size_t>(left_count)) != 0) {
            return false;
        }
    }

    return true;
}

FileEntry read_file_entry(const fs::path& file_path) {
    struct stat info {};
    if (stat(file_path.c_str(), &info) != 0) {
        throw std::runtime_error("Cannot read file metadata: " + file_path.string());
    }

    FileEntry entry;
    entry.path = file_path;
    entry.size = fs::file_size(file_path);
    entry.sha1 = sha1_of_file(file_path);
    entry.inode = info.st_ino;
    entry.device = info.st_dev;
    return entry;
}

std::vector<FileEntry> collect_files(const fs::path& root, Summary& summary) {
    std::vector<FileEntry> files;

    for (const auto& item : fs::recursive_directory_iterator(root)) {
        if (!item.is_regular_file()) {
            continue;
        }

        try {
            FileEntry entry = read_file_entry(item.path());
            files.push_back(entry);
            summary.scanned_files++;
            std::cout << "Scanned: " << entry.path << '\n';
        } catch (const std::exception& ex) {
            std::cerr << "Skip: " << item.path() << " - " << ex.what() << '\n';
        }
    }

    return files;
}

std::unordered_map<GroupKey, std::vector<FileEntry>, GroupKeyHash>
build_groups(const std::vector<FileEntry>& files) {
    std::unordered_map<GroupKey, std::vector<FileEntry>, GroupKeyHash> groups;

    for (const auto& file : files) {
        GroupKey key{file.size, file.sha1};
        groups[key].push_back(file);
    }

    return groups;
}

void replace_duplicates(
    std::unordered_map<GroupKey, std::vector<FileEntry>, GroupKeyHash>& groups,
    Summary& summary) {

    for (auto& [key, bucket] : groups) {
        if (bucket.size() < 2) {
            continue;
        }

        bool group_reported = false;
        const FileEntry* master = &bucket[0];

        for (std::size_t i = 1; i < bucket.size(); ++i) {
            const FileEntry& current = bucket[i];

            if (master->device != current.device) {
                std::cerr << "Cannot link across devices: " << current.path << '\n';
                continue;
            }

            if (master->inode == current.inode) {
                continue;
            }

            if (!same_content(master->path, current.path)) {
                continue;
            }

            if (!group_reported) {
                std::cout << "\nDuplicate group found:\n";
                std::cout << "Keep: " << master->path << '\n';
                summary.duplicate_groups++;
                group_reported = true;
            }

            try {
                std::uintmax_t file_size = fs::file_size(current.path);
                fs::remove(current.path);
                fs::create_hard_link(master->path, current.path);

                std::cout << "Link: " << current.path << " -> " << master->path << '\n';
                summary.replaced_files++;
                summary.saved_bytes += file_size;
            } catch (const std::exception& ex) {
                std::cerr << "Failed: " << current.path << " - " << ex.what() << '\n';
            }
        }
    }
}

void print_summary(const Summary& summary) {
    std::cout << "\nResult:\n";
    std::cout << "Files scanned: " << summary.scanned_files << '\n';
    std::cout << "Duplicate groups: " << summary.duplicate_groups << '\n';
    std::cout << "Files replaced: " << summary.replaced_files << '\n';
    std::cout << "Bytes saved: " << summary.saved_bytes << '\n';
}

int main(int argc, char* argv[]) {
    if (argc != 2) {
        std::cerr << "Usage: " << argv[0] << " <directory>\n";
        std::cerr << "Example: " << argv[0] << " /Users/umut0/Documents/test\n";
        return 1;
    }

    fs::path root = argv[1];
    if (!fs::exists(root)) {
        std::cerr << "Error: path does not exist\n";
        return 1;
    }

    if (!fs::is_directory(root)) {
        std::cerr << "Error: path is not a directory\n";
        return 1;
    }

    Summary summary;

    try {
        std::cout << "Start scan: " << root << "\n\n";
        std::vector<FileEntry> files = collect_files(root, summary);
        auto groups = build_groups(files);
        replace_duplicates(groups, summary);
        print_summary(summary);
    } catch (const std::exception& ex) {
        std::cerr << "Fatal error: " << ex.what() << '\n';
        return 1;
    }

    return 0;
}
